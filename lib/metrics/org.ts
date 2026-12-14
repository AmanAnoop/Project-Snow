import type { SupabaseClient } from "@supabase/supabase-js";

/** Shared chapter counts (org_metrics RPC, migration 074). */
export interface OrgMetrics {
  rosterTotal: number;
  membersActive: number;
  membersNew: number;
  membersAlumni: number;
  accountsTotal: number;
  reimbursementsPending: number;
  reimbursementsPendingAmount: number;
  reimbursementsAwaitingPayment: number;
  tasksOpen: number;
  tasksDone: number;
  nmeRequiredModules: number;
  eventsUpcoming: number;
  today: string | null;
}

/** Statuses that count as a pending reimbursement everywhere. */
export const PENDING_REIMBURSEMENT_STATUSES = ["submitted", "needs_info"] as const;

export function isPendingReimbursement(status: string): boolean {
  return (PENDING_REIMBURSEMENT_STATUSES as readonly string[]).includes(status);
}

const n = (v: unknown) => Number(v ?? 0) || 0;

export function orgMetricsFromJson(j: Record<string, unknown>): OrgMetrics {
  return {
    rosterTotal: n(j.roster_total),
    membersActive: n(j.members_active),
    membersNew: n(j.members_new),
    membersAlumni: n(j.members_alumni),
    accountsTotal: n(j.accounts_total),
    reimbursementsPending: n(j.reimbursements_pending),
    reimbursementsPendingAmount: n(j.reimbursements_pending_amount),
    reimbursementsAwaitingPayment: n(j.reimbursements_awaiting_payment),
    tasksOpen: n(j.tasks_open),
    tasksDone: n(j.tasks_done),
    nmeRequiredModules: n(j.nme_required_modules),
    eventsUpcoming: n(j.events_upcoming),
    today: j.today ? String(j.today) : null,
  };
}

export async function loadOrgMetrics(supabase: SupabaseClient, orgId: string): Promise<OrgMetrics> {
  const { data, error } = await supabase.rpc("org_metrics", { p_org_id: orgId });
  if (!error && data) return orgMetricsFromJson(data as Record<string, unknown>);

  // Database without migration 074: same definitions, counted here.
  const [roster, accounts, reimbs, tasks, nme] = await Promise.all([
    supabase.from("member_profiles").select("membership_status").eq("org_id", orgId),
    supabase.from("org_members").select("id", { count: "exact", head: true }).eq("org_id", orgId).neq("status", "removed"),
    supabase.from("reimbursements").select("status, amount").eq("org_id", orgId),
    supabase.from("tasks").select("status").eq("org_id", orgId),
    supabase.from("nme_modules").select("id", { count: "exact", head: true }).eq("org_id", orgId).eq("is_required", true),
  ]);
  const rows = (roster.data ?? []) as Array<{ membership_status: string }>;
  const r = (reimbs.data ?? []) as Array<{ status: string; amount: number }>;
  const t = (tasks.data ?? []) as Array<{ status: string }>;
  const pending = r.filter((x) => isPendingReimbursement(x.status));
  return {
    rosterTotal: rows.filter((m) => !["removed", "pending_invite"].includes(m.membership_status)).length,
    membersActive: rows.filter((m) => ["active", "new_member"].includes(m.membership_status)).length,
    membersNew: rows.filter((m) => m.membership_status === "new_member").length,
    membersAlumni: rows.filter((m) => m.membership_status === "alumni").length,
    accountsTotal: accounts.count ?? 0,
    reimbursementsPending: pending.length,
    reimbursementsPendingAmount: pending.reduce((s, x) => s + Number(x.amount), 0),
    reimbursementsAwaitingPayment: r.filter((x) => x.status === "approved").length,
    tasksOpen: t.filter((x) => !["done", "cancelled"].includes(x.status)).length,
    tasksDone: t.filter((x) => x.status === "done").length,
    nmeRequiredModules: nme.count ?? 0,
    eventsUpcoming: 0,
    today: null,
  };
}
