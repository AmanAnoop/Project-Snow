import { NextResponse } from "next/server";
import { dbError, logError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { normalizeBudgetList, normalizeBudgetRecord } from "@/lib/budget-api";
import { budgetWriteClient } from "@/lib/budget-write";
import { requireAnyPermission } from "@/lib/finance-permissions";
import { DEFAULT_EXPENSE_LINES, DEFAULT_INCOME_LINES } from "@/lib/budget-sync";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { isMissingBudgetArchiveColumn } from "@/lib/budget-archive-column";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  const includeArchived = searchParams.get("include_archived") === "1";
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const denied = await requireAnyPermission(supabase, orgId, "manage_budget", "view_payments", "manage_payments");
  if (denied) return denied;

  let query = supabase
    .from("budgets")
    .select("*, budget_lines(*)")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (!includeArchived) {
    query = query.is("archived_at", null);
  }

  let { data, error } = await query;
  if (isMissingBudgetArchiveColumn(error)) {
    const fallback = await supabase
      .from("budgets")
      .select("*, budget_lines(*)")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false });
    data = fallback.data;
    error = fallback.error;
  }
  if (error) return dbError(error, { where: "budget.GET" });
  return NextResponse.json(normalizeBudgetList(data ?? []));
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { orgId, label, period, fiscalYear, semester, totalBudget, notes, lines } = body;
  if (!orgId || !label?.trim()) {
    return NextResponse.json({ error: "orgId and label required" }, { status: 400 });
  }

  const write = await budgetWriteClient(String(orgId));
  if (!write.ok) return write.response;
  const { db } = write;

  const insertBase = {
    org_id: orgId,
    label: String(label).trim(),
    period: period ?? "semester",
    fiscal_year: fiscalYear ?? new Date().getFullYear(),
    semester: semester || null,
    total_budget: parseFloat(totalBudget ?? "0"),
    notes: notes || null,
  };

  let { data: budget, error } = await db
    .from("budgets")
    .insert({ ...insertBase, archived_at: null })
    .select()
    .single();

  if (isMissingBudgetArchiveColumn(error)) {
    ({ data: budget, error } = await db.from("budgets").insert(insertBase).select().single());
  }

  if (error) return dbError(error, { where: "budget.POST" });

  const lineRows = lines?.length
    ? lines.map((l: Record<string, unknown>) => ({
        budget_id: budget.id,
        category: l.category,
        type: l.type,
        description: l.description || null,
        budgeted: parseFloat(String(l.budgeted ?? "0")),
        actual: parseFloat(String(l.actual ?? "0")),
      }))
    : [
        ...DEFAULT_INCOME_LINES.map((category) => ({
          budget_id: budget.id,
          category,
          type: "income",
          description: "Linked to Payments",
          budgeted: 0,
          actual: 0,
        })),
        ...DEFAULT_EXPENSE_LINES.map((category) => ({
          budget_id: budget.id,
          category,
          type: "expense",
          description: "Linked to Reimbursements",
          budgeted: 0,
          actual: 0,
        })),
      ];

  if (lineRows.length) {
    const { error: linesError } = await db.from("budget_lines").insert(lineRows);
    if (linesError) {
      await db.from("budgets").delete().eq("id", budget.id);
      return dbError(linesError, { where: "budget.POST" });
    }
  }

  void triggerBudgetSyncForOrg(orgId, user.id);

  const { data: full } = await db
    .from("budgets")
    .select("*, budget_lines(*)")
    .eq("id", budget.id)
    .single();

  return NextResponse.json(
    full ? normalizeBudgetRecord(full as Record<string, unknown>) : normalizeBudgetRecord(budget as Record<string, unknown>),
    { status: 201 },
  );
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const {
    budgetId,
    lineId,
    action,
    category,
    type,
    description,
    budgeted,
    actual,
    orgId,
    label,
    ...updates
  } = body;

  let resolvedOrgId = orgId as string | undefined;
  if (!resolvedOrgId && budgetId) {
    const { data: b } = await supabase.from("budgets").select("org_id").eq("id", budgetId).maybeSingle();
    resolvedOrgId = b?.org_id;
  }
  if (!resolvedOrgId && lineId) {
    const { data: line } = await supabase
      .from("budget_lines")
      .select("budget_id, budgets(org_id)")
      .eq("id", lineId)
      .maybeSingle();
    const budgets = line?.budgets as { org_id?: string } | { org_id?: string }[] | null;
    const b = Array.isArray(budgets) ? budgets[0] : budgets;
    resolvedOrgId = b?.org_id;
  }

  if (!resolvedOrgId) {
    return NextResponse.json({ error: "orgId or budgetId required" }, { status: 400 });
  }

  const write = await budgetWriteClient(resolvedOrgId);
  if (!write.ok) return write.response;
  const { db } = write;

  // The role check above was for resolvedOrgId. Every id in the body must
  // belong to that same organization before the service client touches it.
  if (budgetId) {
    const { data: owned } = await db.from("budgets").select("id").eq("id", budgetId).eq("org_id", resolvedOrgId).maybeSingle();
    if (!owned) return NextResponse.json({ error: "Budget not found" }, { status: 404 });
  }
  if (lineId) {
    const { data: ownedLine } = await db
      .from("budget_lines")
      .select("id, budgets!inner(org_id)")
      .eq("id", lineId)
      .eq("budgets.org_id", resolvedOrgId)
      .maybeSingle();
    if (!ownedLine) return NextResponse.json({ error: "Budget line not found" }, { status: 404 });
  }

  if (action === "archive" && budgetId) {
    const { error } = await db
      .from("budgets")
      .update({ archived_at: new Date().toISOString() })
      .eq("id", budgetId)
      .eq("org_id", resolvedOrgId);
    if (isMissingBudgetArchiveColumn(error)) {
      logError("budget.PATCH.archive", error);
      return NextResponse.json({ error: "Budgets can't be archived yet. Tell the TouseOS team." }, { status: 503 });
    }
    if (error) return dbError(error, { where: "budget.PATCH" });
    const { data: full } = await db.from("budgets").select("*, budget_lines(*)").eq("id", budgetId).single();
    return NextResponse.json(full ? normalizeBudgetRecord(full as Record<string, unknown>) : { archived: true });
  }

  if (action === "restore" && budgetId) {
    const { error } = await db
      .from("budgets")
      .update({ archived_at: null })
      .eq("id", budgetId)
      .eq("org_id", resolvedOrgId);
    if (isMissingBudgetArchiveColumn(error)) {
      logError("budget.PATCH.archive", error);
      return NextResponse.json({ error: "Budgets can't be archived yet. Tell the TouseOS team." }, { status: 503 });
    }
    if (error) return dbError(error, { where: "budget.PATCH" });
    const { data: full } = await db.from("budgets").select("*, budget_lines(*)").eq("id", budgetId).single();
    return NextResponse.json(full ? normalizeBudgetRecord(full as Record<string, unknown>) : { restored: true });
  }

  if (action === "delete_budget" && budgetId) {
    const { error } = await db.from("budgets").delete().eq("id", budgetId).eq("org_id", resolvedOrgId);
    if (error) return dbError(error, { where: "budget.PATCH" });
    await db.from("audit_logs").insert({
      org_id: resolvedOrgId,
      actor_id: user.id,
      action: "budget_deleted",
      resource_type: "budgets",
      resource_id: budgetId,
    });
    return NextResponse.json({ deleted: true, budgetId });
  }

  if (action === "delete" && lineId) {
    const { error } = await db.from("budget_lines").delete().eq("id", lineId);
    if (error) return dbError(error, { where: "budget.PATCH" });
    return NextResponse.json({ deleted: true });
  }

  // An officer lets the sync keep a line from now on. `actual` is the amount they saw: if it changed since, they look again.
  if (action === "hand_to_sync" && lineId) {
    const { data, error } = await db.from("budget_lines").update({ synced_amount: actual, actual_typed_at: null }).eq("id", lineId).eq("actual", actual).select("id");
    if (error) return dbError(error, { where: "budget.PATCH" });
    if (!data?.length) return NextResponse.json({ error: "This amount changed. Look at it again first." }, { status: 409 });
    return NextResponse.json({ handed: true });
  }

  if (action === "add" && budgetId) {
    const { data, error } = await db.from("budget_lines").insert({
      budget_id: budgetId,
      category,
      type: type ?? "expense",
      description: description || null,
      budgeted: parseFloat(String(budgeted ?? "0")),
      actual: parseFloat(String(actual ?? "0")),
      // An amount a person typed is theirs: the sync leaves it alone.
      ...(parseFloat(String(actual ?? "0")) !== 0 ? { actual_typed_at: new Date().toISOString() } : {}),
    }).select().single();
    if (error) return dbError(error, { where: "budget.PATCH" });
    return NextResponse.json(data);
  }

  if (lineId) {
    const lineUpdates: Record<string, unknown> = {};
    if (actual !== undefined) {
      lineUpdates.actual = actual;
      // An amount a person typed is theirs: the sync leaves it alone.
      lineUpdates.actual_typed_at = new Date().toISOString();
    }
    if (budgeted !== undefined) lineUpdates.budgeted = budgeted;
    if (category !== undefined) lineUpdates.category = category;
    if (type !== undefined) lineUpdates.type = type;
    if (description !== undefined) lineUpdates.description = description;
    if (updates.notes !== undefined) lineUpdates.notes = updates.notes;
    if (Object.keys(lineUpdates).length === 0) {
      return NextResponse.json({ error: "No changes supplied" }, { status: 400 });
    }
    const { data, error } = await db.from("budget_lines").update(lineUpdates).eq("id", lineId).select().single();
    if (error) return dbError(error, { where: "budget.PATCH" });
    return NextResponse.json(data);
  }

  if (budgetId) {
    const budgetUpdates: Record<string, unknown> = {};
    for (const key of ["period", "fiscal_year", "semester", "event_id", "total_budget", "notes"] as const) {
      if (updates[key] !== undefined) budgetUpdates[key] = updates[key];
    }
    if (label !== undefined) budgetUpdates.label = label;
    if (Object.keys(budgetUpdates).length === 0) {
      return NextResponse.json({ error: "No changes supplied" }, { status: 400 });
    }
    const { data, error } = await db.from("budgets").update(budgetUpdates).eq("id", budgetId).eq("org_id", resolvedOrgId).select().single();
    if (error) return dbError(error, { where: "budget.PATCH" });
    return NextResponse.json(data);
  }

  return NextResponse.json({ error: "budgetId or lineId required" }, { status: 400 });
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const budgetId = searchParams.get("budget_id");
  const orgId = searchParams.get("org_id");
  if (!budgetId || !orgId) {
    return NextResponse.json({ error: "budget_id and org_id required" }, { status: 400 });
  }

  const write = await budgetWriteClient(orgId);
  if (!write.ok) return write.response;

  const { error } = await write.db.from("budgets").delete().eq("id", budgetId).eq("org_id", orgId);
  if (error) return dbError(error, { where: "budget.DELETE" });

  await write.db.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "budget_deleted",
    resource_type: "budgets",
    resource_id: budgetId,
  });

  return NextResponse.json({ deleted: true, budgetId });
}
