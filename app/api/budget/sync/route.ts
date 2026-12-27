import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { normalizeBudgetRecord } from "@/lib/budget-api";
import { budgetWriteClient } from "@/lib/budget-write";
import { applyBudgetSync } from "@/lib/budget-sync";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, budgetId } = await request.json();
  if (!orgId || !budgetId) {
    return NextResponse.json({ error: "orgId and budgetId required" }, { status: 400 });
  }

  const write = await budgetWriteClient(String(orgId));
  if (!write.ok) return write.response;

  try {
    const { updates, kept, ledger, budget } = await applyBudgetSync(write.db, orgId, budgetId, {
      actorId: user.id,
    });

    return NextResponse.json({
      budget: budget ? normalizeBudgetRecord(budget as Record<string, unknown>) : null,
      updates,
      kept,
      ledger,
      summary: {
        totalCollected: ledger.totalCollected,
        reimbursementsPaid: ledger.totalPaidReimbursements,
        approvedUnpaid: ledger.approvedReimbursementsUnpaid,
      },
    });
  } catch (err) {
    return dbError(err, { where: "budget.sync", fallback: "The budget wasn't updated. Try again." });
  }
}
