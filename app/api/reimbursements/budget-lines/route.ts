import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";

/**
 * Budget lines a reimbursement can be filed against: the expense lines of the
 * event's own budget (when an event is given) and of the chapter's current
 * (non-archived) budgets. Matches `budgetLineAllowed` and the migration 087 trigger.
 */
export const GET = orgRoute(
  { query: z.object({ org_id: uuid, event_id: uuid.optional() }) },
  async ({ supabase, orgId, query }) => {
    const { data, error } = await supabase
      .from("budgets")
      .select("id, label, event_id, archived_at, created_at, budget_lines(id, category, type)")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false });
    if (error) return NextResponse.json({ error: "Couldn't load budget lines" }, { status: 500 });

    type BudgetRow = {
      id: string;
      label: string;
      event_id: string | null;
      archived_at: string | null;
      budget_lines: Array<{ id: string; category: string; type: string }> | null;
    };
    const budgets = (data ?? []) as BudgetRow[];
    const relevant = budgets.filter((b) =>
      b.event_id ? b.event_id === query.event_id : !b.archived_at,
    );
    const lines = relevant.flatMap((b) =>
      (b.budget_lines ?? [])
        .filter((l) => l.type === "expense")
        .map((l) => ({
          id: l.id,
          category: l.category,
          budget_label: b.label,
          is_event_budget: Boolean(b.event_id),
        })),
    );
    // Event lines first.
    lines.sort((a, b) => Number(b.is_event_budget) - Number(a.is_event_budget) || a.category.localeCompare(b.category));
    return NextResponse.json({ lines });
  },
);
