import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCampaignGiving } from "@/lib/finance-campaigns";
import { fetchAllRows } from "@/lib/supabase/paging";

export interface PaymentRow {
  id: string;
  amount: number | string;
  paid_amount: number | string;
  status: string;
  category: string | null;
  title?: string | null;
}

export type PaymentWithItem = {
  id: string;
  amount: number | string;
  paid_amount: number | string;
  status: string;
  payment_items?: { category?: string; title?: string } | { category?: string; title?: string }[] | null;
};

/** Flatten payments + nested payment_items for ledger/sync. */
export function normalizePaymentsForLedger(rows: PaymentWithItem[]): PaymentRow[] {
  return rows.map((p) => {
    const item = Array.isArray(p.payment_items) ? p.payment_items[0] : p.payment_items;
    return {
      id: p.id,
      amount: p.amount,
      paid_amount: p.paid_amount,
      status: p.status,
      category: item?.category ?? null,
      title: item?.title ?? null,
    };
  });
}

export const PAYMENT_SELECT = "id, amount, paid_amount, status, payment_items(category, title)";

export interface ReimbursementRow {
  id: string;
  amount: number | string;
  status: string;
  category: string;
  event_id?: string | null;
  budget_line_id?: string | null;
}

/**
 * Which reimbursements a budget's sync counts, and where.
 *  - An event budget counts only that event's reimbursements; a chapter
 *    budget counts all of them.
 *  - A paid reimbursement linked to a line of this budget (`budget_line_id`)
 *    counts on that line; everything else goes to the shared
 *    "Reimbursements (paid)" line. Each reimbursement is counted once.
 */
export function splitReimbursementsForBudget(
  reimbs: ReimbursementRow[],
  budget: { eventId: string | null; lineIds: Set<string> },
): { unlinked: ReimbursementRow[]; paidByLine: Map<string, number> } {
  const scoped = budget.eventId ? reimbs.filter((r) => r.event_id === budget.eventId) : reimbs;
  const paidByLine = new Map<string, number>();
  const unlinked: ReimbursementRow[] = [];
  for (const r of scoped) {
    if (r.budget_line_id && budget.lineIds.has(r.budget_line_id)) {
      if (r.status === "paid") paidByLine.set(r.budget_line_id, (paidByLine.get(r.budget_line_id) ?? 0) + Number(r.amount ?? 0));
      continue;
    }
    unlinked.push(r);
  }
  return { unlinked, paidByLine };
}

/** Map payment.category → budget income line label */
export const PAYMENT_INCOME_LINE: Record<string, string> = {
  dues: "Chapter dues",
  fees: "Chapter dues",
  national_dues: "National dues",
  housing: "Housing & rent",
  housing_charges: "Housing & rent",
  social_fees: "Social & formal fees",
  formal_fees: "Social & formal fees",
  philanthropy: "Philanthropy & donations",
  merchandise: "Merchandise income",
  team_dues: "Team dues",
  travel: "Travel & sports income",
  tournament: "Travel & sports income",
  uniforms: "Equipment & uniforms income",
  other: "Other income",
};

/** Late fees are on the receipt, not in a charge's paid amount, so they have their own line. */
export const LATE_FEE_LINE = "Late fees";

export const DEFAULT_INCOME_LINES = [
  "Chapter dues",
  "National dues",
  "Housing & rent",
  "Philanthropy & donations",
  "Social & formal fees",
  "Merchandise income",
  "Team dues",
  "Travel & sports income",
  "Other income",
];

export const DEFAULT_EXPENSE_LINES = [
  "Reimbursements (paid)",
  "Reimbursements (approved, unpaid)",
  "Events & programming",
  "Operations",
  "Other expenses",
];

export function paymentBudgetLine(category: string | null): string {
  if (!category) return "Chapter dues";
  return PAYMENT_INCOME_LINE[category] ?? "Other income";
}

export function aggregatePaymentIncome(payments: PaymentRow[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const p of payments) {
    const collected = Number(p.paid_amount ?? 0);
    if (collected <= 0) continue;
    const line = paymentBudgetLine(p.category);
    totals.set(line, (totals.get(line) ?? 0) + collected);
  }
  return totals;
}

export function aggregateReimbursementExpenses(reimbs: ReimbursementRow[]): {
  paidByCategory: Map<string, number>;
  paidTotal: number;
  approvedUnpaid: number;
} {
  const paidByCategory = new Map<string, number>();
  let paidTotal = 0;
  let approvedUnpaid = 0;

  for (const r of reimbs) {
    const amt = Number(r.amount ?? 0);
    if (r.status === "paid") {
      paidTotal += amt;
      const line = `Reimbursement: ${r.category}`;
      paidByCategory.set(line, (paidByCategory.get(line) ?? 0) + amt);
    } else if (r.status === "approved") {
      approvedUnpaid += amt;
    }
  }

  return { paidByCategory, paidTotal, approvedUnpaid };
}

export interface FinanceLedger {
  incomeByLine: Array<{ line: string; amount: number }>;
  expenseByLine: Array<{ line: string; amount: number }>;
  /** Everything received: applied to charges, late fees and donations. */
  totalCollected: number;
  /** The part applied to charges, after refunds. */
  appliedToCharges: number;
  /** Late fees paid, less any refunded. */
  lateFees: number;
  totalPaidReimbursements: number;
  approvedReimbursementsUnpaid: number;
  philanthropyCampaigns: number;
  paymentCount: number;
  reimbursementCount: number;
}

export function buildFinanceLedger(
  payments: PaymentRow[],
  reimbs: ReimbursementRow[],
  philanthropyRaised = 0,
  lateFees = 0,
): FinanceLedger {
  const incomeMap = aggregatePaymentIncome(payments);
  const appliedToCharges = [...incomeMap.values()].reduce((sum, amount) => sum + amount, 0);
  if (lateFees > 0) incomeMap.set(LATE_FEE_LINE, lateFees);
  if (philanthropyRaised > 0) {
    incomeMap.set(
      "Philanthropy & donations",
      (incomeMap.get("Philanthropy & donations") ?? 0) + philanthropyRaised,
    );
  }

  const { paidTotal, approvedUnpaid } = aggregateReimbursementExpenses(reimbs);

  const incomeByLine = [...incomeMap.entries()]
    .map(([line, amount]) => ({ line, amount: Math.round(amount * 100) / 100 }))
    .sort((a, b) => b.amount - a.amount);

  const expenseByLine: Array<{ line: string; amount: number }> = [];
  if (paidTotal > 0) {
    expenseByLine.push({ line: "Reimbursements (paid)", amount: Math.round(paidTotal * 100) / 100 });
  }
  if (approvedUnpaid > 0) {
    expenseByLine.push({
      line: "Reimbursements (approved, unpaid)",
      amount: Math.round(approvedUnpaid * 100) / 100,
    });
  }

  const totalCollected = incomeByLine.reduce((s, i) => s + i.amount, 0);

  return {
    incomeByLine,
    expenseByLine,
    totalCollected: Math.round(totalCollected * 100) / 100,
    appliedToCharges: Math.round(appliedToCharges * 100) / 100,
    lateFees,
    totalPaidReimbursements: Math.round(paidTotal * 100) / 100,
    approvedReimbursementsUnpaid: Math.round(approvedUnpaid * 100) / 100,
    philanthropyCampaigns: philanthropyRaised,
    paymentCount: payments.filter((p) => Number(p.paid_amount) > 0).length,
    reimbursementCount: reimbs.length,
  };
}

/** The chapter's money in and out, with the rows it was made from. Reads every row, or throws. */
export async function loadFinanceLedger(supabase: SupabaseClient, orgId: string) {
  const [paymentsRes, { raised: philanthropyRaised }, reimbsRes, lateFeesRes] = await Promise.all([
    fetchAllRows<PaymentWithItem>(() => supabase.from("payments").select(PAYMENT_SELECT).eq("org_id", orgId)),
    loadCampaignGiving(supabase, orgId),
    fetchAllRows<ReimbursementRow & { id: string }>(() => supabase.from("reimbursements").select("id, amount, status, category, event_id, budget_line_id").eq("org_id", orgId)),
    supabase.rpc("org_late_fees_received", { p_org_id: orgId }),
  ]);
  if (paymentsRes.error) throw paymentsRes.error;
  if (lateFeesRes.error) throw lateFeesRes.error;
  if (reimbsRes.error) throw reimbsRes.error;
  const payments = normalizePaymentsForLedger(paymentsRes.data);
  const reimbursements: ReimbursementRow[] = reimbsRes.data;
  const lateFees = Number(lateFeesRes.data ?? 0);
  return { ledger: buildFinanceLedger(payments, reimbursements, philanthropyRaised, lateFees), payments, reimbursements, philanthropyRaised, lateFees };
}

type BudgetLineRow = {
  id: string;
  category: string;
  type: string;
  actual: number;
  /** What the sync last wrote here (migration 320). Empty when it hasn't since then. */
  synced_amount?: number | string | null;
  /** When a person last typed the amount (migration 320). */
  actual_typed_at?: string | null;
};

const PAYMENTS_LINE = "Synced from Payments module";
const APPROVED_LINE = "Approved reimbursements not yet paid";
/** The lines payments, late fees and donations are recorded on. */
const PAYMENT_LINES = new Set([...Object.values(PAYMENT_INCOME_LINE), LATE_FEE_LINE, "Philanthropy & donations"]);
const sameAmount = (a: unknown, b: unknown) => Math.abs(Number(a ?? 0) - Number(b ?? 0)) <= 0.009;

/** A line the sync left alone, because the amount on it isn't the sync's own. */
export interface KeptLine {
  lineId: string;
  category: string;
  entered: number;
  calculated: number;
  /** What an old activity entry says the sync wrote. Only a hint for whoever reviews it: it is never a reason to change the line. */
  lastSynced: number | null;
}

/**
 * Whether the amount on a line is the sync's own, so the sync may change it.
 * Only what the line itself records decides (migration 320), never its name,
 * its description or the activity log. An older amount has no such record, so
 * it stays as it is, for an officer to review.
 */
function isSyncsOwn(line: BudgetLineRow): boolean {
  if (line.actual_typed_at) return false;
  if (line.synced_amount !== null && line.synced_amount !== undefined) return sameAmount(line.synced_amount, line.actual);
  return sameAmount(line.actual, 0); // Nothing on it yet.
}

/** What old activity entries say about these lines, to help a review. A log that can't be read gives no hints, and never stops the sync. */
async function loadSyncHints(supabase: SupabaseClient, orgId: string, budgetId: string, lineIds: string[]): Promise<Map<string, number>> {
  const hints = new Map<string, number>();
  if (lineIds.length === 0) return hints;
  try {
    const { data, error } = await supabase
      .from("audit_logs")
      .select("metadata, created_at")
      .eq("org_id", orgId)
      .eq("resource_id", budgetId)
      .eq("action", "budget_synced")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw error;
    for (const entry of data ?? []) {
      const written: unknown = (entry.metadata as { updates?: unknown } | null)?.updates;
      for (const u of (Array.isArray(written) ? written : []) as Array<{ lineId?: unknown; next?: unknown } | null>) {
        const id = String(u?.lineId ?? "");
        const amount = Number(u?.next);
        if (lineIds.includes(id) && Number.isFinite(amount) && !hints.has(id)) hints.set(id, amount);
      }
    }
  } catch (err) {
    console.error("[budget-sync] no hints from the activity log", err instanceof Error ? err.message : (err as { message?: string })?.message);
  }
  return hints;
}

export async function applyBudgetSync(
  supabase: SupabaseClient,
  orgId: string,
  budgetId: string,
  opts?: { actorId?: string },
): Promise<{
  updates: Array<{ lineId: string; category: string; previous: number; next: number }>;
  kept: KeptLine[];
  ledger: FinanceLedger;
  budget: unknown;
}> {
  const { data: budget, error: budgetError } = await supabase
    .from("budgets")
    .select("id, org_id, event_id, budget_lines(*)")
    .eq("id", budgetId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (budgetError) throw budgetError;
  if (!budget) throw new Error("Budget not found");

  // Throws when a read fails: saving totals made from part of the rows would be worse than not syncing.
  const { ledger, payments, reimbursements: allReimbs, philanthropyRaised, lateFees } = await loadFinanceLedger(supabase, orgId);
  const eventId = (budget as { event_id?: string | null }).event_id ?? null;

  const budgetLineIds = new Set(((budget.budget_lines ?? []) as Array<{ id: string }>).map((l) => l.id));
  const { unlinked: reimbs, paidByLine } = splitReimbursementsForBudget(allReimbs, { eventId, lineIds: budgetLineIds });
  // An event budget doesn't carry the chapter's dues or donations.
  const incomeMap = eventId ? new Map<string, number>() : aggregatePaymentIncome(payments);
  if (!eventId && philanthropyRaised > 0) {
    incomeMap.set(
      "Philanthropy & donations",
      (incomeMap.get("Philanthropy & donations") ?? 0) + philanthropyRaised,
    );
  }

  const { paidTotal, approvedUnpaid } = aggregateReimbursementExpenses(reimbs);

  let lines = (budget.budget_lines ?? []) as BudgetLineRow[];
  const updates: Array<{ lineId: string; category: string; previous: number; next: number }> = [];

  const kept: KeptLine[] = [];
  function keep(line: BudgetLineRow, calculated: number) {
    if (!sameAmount(line.actual, calculated)) kept.push({ lineId: line.id, category: line.category, entered: Number(line.actual ?? 0), calculated, lastSynced: null });
  }

  /**
   * Saves an amount on a line that holds the sync's own amount, and leaves any
   * other line alone. Throws when a save fails: a sync that wasn't saved must
   * never look like one that was.
   */
  async function save(line: BudgetLineRow, amount: number) {
    if (!isSyncsOwn(line)) return keep(line, amount);
    const read = line.actual;
    const previous = Number(read ?? 0);
    const moved = !sameAmount(previous, amount);
    if (!moved && line.synced_amount !== null && line.synced_amount !== undefined) return;
    // Only while the line still says what was read, so an amount typed in the meantime stays.
    const change = supabase.from("budget_lines").update({ actual: amount, synced_amount: amount }).eq("id", line.id).is("actual_typed_at", null);
    const { data, error } = await (read === null ? change.is("actual", null) : change.eq("actual", read)).select("id");
    if (error) throw error;
    if (!data?.length) {
      const { data: now, error: readError } = await supabase.from("budget_lines").select("id, actual, actual_typed_at").eq("id", line.id).maybeSingle();
      if (readError) throw readError;
      if (now && !now.actual_typed_at && sameAmount(now.actual, previous)) throw new Error(`Budget line ${line.id} was not saved`);
      if (now) keep({ ...line, actual: now.actual }, amount);
      return;
    }
    if (moved) updates.push({ lineId: line.id, category: line.category, previous, next: amount });
    line.actual = amount;
    line.synced_amount = amount;
  }

  async function upsertLine(category: string, type: "income" | "expense", amount: number, description: string) {
    const named = lines.filter((l) => l.category === category && l.type === type);
    const line = named.find((l) => isSyncsOwn(l)) ?? named[0];
    if (line) return save(line, Math.max(amount, 0));
    if (amount <= 0) return;
    const { data: created, error } = await supabase
      .from("budget_lines")
      .insert({ budget_id: budgetId, category, type, description, budgeted: amount, actual: amount, synced_amount: amount })
      .select("id, category, type, actual, description, synced_amount")
      .single();
    if (error) throw error;
    lines = [...lines, created as BudgetLineRow];
    updates.push({ lineId: String(created.id), category, previous: 0, next: amount });
  }

  if (!eventId) {
    if (lateFees > 0) incomeMap.set(LATE_FEE_LINE, lateFees);
    for (const [lineName, amount] of incomeMap.entries()) {
      await upsertLine(lineName, "income", amount, lineName === LATE_FEE_LINE ? "Late fees paid with card payments" : PAYMENTS_LINE);
    }
    // Income that has all gone back since, on the lines payments go to. An older amount there is listed for review.
    for (const line of lines.filter((l) => l.type === "income" && !incomeMap.has(l.category) && Number(l.actual) > 0)) {
      if ((line.synced_amount !== null && line.synced_amount !== undefined) || PAYMENT_LINES.has(line.category)) await save(line, 0);
    }
  }

  await upsertLine("Reimbursements (paid)", "expense", paidTotal, "Synced from paid reimbursements");
  // Lines that reimbursements were filed against carry their own spend.
  for (const [lineId, amount] of paidByLine.entries()) {
    const line = lines.find((l) => l.id === lineId);
    if (line) await save(line, amount);
  }
  // Zero stale per-category reimbursement lines from older sync versions (avoid double-counting)
  for (const line of lines.filter((l) => l.type === "expense" && l.category.startsWith("Reimbursement:"))) {
    if (Number(line.actual) > 0) await save(line, 0);
  }
  await upsertLine("Reimbursements (approved, unpaid)", "expense", approvedUnpaid, APPROVED_LINE);

  const hints = await loadSyncHints(supabase, orgId, budgetId, kept.map((k) => k.lineId));
  for (const line of kept) line.lastSynced = hints.get(line.lineId) ?? null;

  if (opts?.actorId) {
    const { error: auditError } = await supabase.from("audit_logs").insert({
      org_id: orgId,
      actor_id: opts.actorId,
      action: "budget_synced",
      resource_type: "budgets",
      resource_id: budgetId,
      metadata: { updates, kept, ledger },
    });
    if (auditError) throw auditError;
  }

  const { data: refreshed, error: refreshError } = await supabase
    .from("budgets")
    .select("*, budget_lines(*)")
    .eq("id", budgetId)
    .single();
  if (refreshError) throw refreshError;

  return { updates, kept, ledger, budget: refreshed };
}

/** Sync the org's most recently created budget (if any). */
export async function syncActiveOrgBudget(
  supabase: SupabaseClient,
  orgId: string,
  actorId?: string,
) {
  const { data: budget, error } = await supabase
    .from("budgets")
    .select("id")
    .eq("org_id", orgId)
    // Event budgets (from the event blueprint) are not the chapter budget.
    .is("event_id", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!budget) return null;
  return applyBudgetSync(supabase, orgId, budget.id, { actorId });
}
