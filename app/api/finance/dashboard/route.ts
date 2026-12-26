import { NextResponse } from "next/server";
import { requireFinanceOfficer } from "@/lib/finance-api";
import { DEFAULT_BUDGET_CATEGORIES } from "@/lib/finance-categories";
import { dbError } from "@/lib/api/errors";
import { loadFinanceSnapshot } from "@/lib/metrics/finance";
import { loadCardPaymentStatus } from "@/lib/payments/switch";
import { isBankSyncOn } from "@/lib/plaid";
import { fetchAllRows } from "@/lib/supabase/paging";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const orgId = url.searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const auth = await requireFinanceOfficer(orgId);
  if (!auth.ok) return auth.response;

  const { data: settings } = await auth.supabase
    .from("finance_org_settings")
    .select("*")
    .eq("org_id", orgId)
    .maybeSingle();

  const since = new Date();
  since.setMonth(since.getMonth() - 4);

  let loaded;
  try {
    loaded = await Promise.all([
      loadCardPaymentStatus(orgId),
      // The same numbers Dues, Home, Admin and Health show.
      loadFinanceSnapshot(auth.supabase, orgId),
      fetchAllRows<{ id: string; status: string }>(() => auth.supabase.from("payments").select("id, status").eq("org_id", orgId)),
      fetchAllRows<{ id: string; amount: number; category_key: string | null; source: string }>(() => auth.supabase.from("finance_transactions")
        .select("id, amount, category_key, source").eq("org_id", orgId).gte("occurred_at", since.toISOString())),
    ]);
  } catch (err) {
    return dbError(err, { where: "GET /api/finance/dashboard" });
  }
  const [cards, { summary }, charges, transactions] = loaded;
  const failed = charges.error ?? transactions.error;
  if (failed) return dbError(failed, { where: "GET /api/finance/dashboard" });

  const count = (...statuses: string[]) => (charges.data ?? []).filter((p) => statuses.includes(p.status)).length;
  const memberStats = {
    paid: count("paid"),
    unpaid: count("pending", "overdue"),
    partial: count("partial"),
    waived: count("waived"),
    failed: count("failed"),
  };

  let totalSpent = 0;
  const spendByCategory: Record<string, number> = {};
  for (const t of transactions.data ?? []) {
    if (t.source === "plaid" && Number(t.amount) < 0) {
      const spend = Math.abs(Number(t.amount));
      totalSpent += spend;
      const key = t.category_key ?? "misc";
      spendByCategory[key] = (spendByCategory[key] ?? 0) + spend;
    }
  }

  const { data: budget } = await auth.supabase
    .from("budgets")
    .select("id, label, total_budget, budget_lines(id, category, type, description, budgeted, actual)")
    .eq("org_id", orgId)
    .is("archived_at", null)
    .is("event_id", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const categoryProgress = DEFAULT_BUDGET_CATEGORIES
    .filter((c) => c.type === "expense")
    .map((c) => {
      const line = budget?.budget_lines?.find((l: { category?: string; description?: string | null }) => {
        const desc = String(l.description ?? "");
        return desc === `finance:${c.key}` || l.category === c.label;
      });
      const budgeted = Number(line?.budgeted ?? 0);
      const actual = spendByCategory[c.key] ?? Number(line?.actual ?? 0);
      const pct = budgeted > 0 ? Math.round((actual / budgeted) * 100) : 0;
      let health: "green" | "yellow" | "red" = "green";
      if (budgeted > 0 && pct >= 100) health = "red";
      else if (budgeted > 0 && pct >= 85) health = "yellow";
      return { key: c.key, label: c.label, budgeted, actual, pct, health };
    });

  // With bank sync off there is no balance, and nothing worked out from one.
  const bankOn = isBankSyncOn() && settings?.plaid_status != null && settings.plaid_status !== "disconnected";
  const balance = bankOn ? Number(settings?.plaid_balance_current ?? 0) : null;
  const threshold = settings?.balance_alert_threshold != null
    ? Number(settings.balance_alert_threshold)
    : null;
  const balanceAlert = balance != null && threshold != null && balance < threshold;

  const burnPerDay = totalSpent / Math.max(1, Math.ceil((Date.now() - since.getTime()) / 86400000));
  const daysLeftInSemester = 90;
  const projectedBalance = balance == null ? null : balance - burnPerDay * daysLeftInSemester + summary.outstanding * 0.5;

  return NextResponse.json({
    settings,
    needsSetup: !settings?.setup_completed_at,
    plaid: {
      on: isBankSyncOn(),
      status: bankOn ? settings?.plaid_status : "disconnected",
      institutionName: settings?.plaid_institution_name,
      lastSyncedAt: bankOn ? settings?.plaid_last_synced_at : null,
      expired: bankOn && (settings?.plaid_status === "expired" || settings?.plaid_status === "error"),
    },
    cards: { canPay: cards.canPay, reason: cards.reason },
    stats: {
      bankBalance: balance,
      duesCollected: summary.collected,
      duesOutstanding: summary.outstanding,
      duesExpected: summary.charged,
      totalSpent,
      balanceAlert,
    },
    memberStats,
    categoryProgress,
    projectedEndBalance: projectedBalance,
    activeBudgetId: budget?.id ?? null,
  });
}
