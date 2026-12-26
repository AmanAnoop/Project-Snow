import type { SupabaseClient } from "@supabase/supabase-js";
import { computeHealthScore } from "@/lib/health-score";
import { loadFinanceSnapshot } from "@/lib/metrics/finance";
import { createServiceClient } from "@/lib/supabase/server";

export async function loadHealthScoreForOrg(
  supabase: SupabaseClient,
  orgId: string,
  userId?: string,
) {
  const { data: org } = await supabase.from("organizations").select("type").eq("id", orgId).single();
  if (!org) return { error: "Org not found" as const };

  const [
    membersRes, paymentsRes, pnmRes, eventsRes, tasksRes, reimbsRes, budgetsRes, finance,
  ] = await Promise.all([
    supabase.from("member_profiles").select("membership_status, payment_status, attendance_rate, forms_completed, forms_required").eq("org_id", orgId).not("membership_status", "in", "(pending_invite,removed)"),
    supabase.from("payments").select("amount, paid_amount, status").eq("org_id", orgId),
    supabase.from("pnm_leads").select("status").eq("org_id", orgId),
    supabase.from("events").select("id").eq("org_id", orgId),
    supabase.from("tasks").select("status").eq("org_id", orgId),
    supabase.from("reimbursements").select("status, created_at").eq("org_id", orgId),
    supabase.from("budgets").select("*, budget_lines(*)").eq("org_id", orgId).is("archived_at", null).is("event_id", null),
    loadFinanceSnapshot(supabase, orgId),
  ]);

  // A failed read counts as "no data" below, which would move the score.
  let partial = false;
  const check = (part: string, error: { message: string } | null) => {
    if (!error) return;
    partial = true;
    console.error(`[health] could not read ${part}`, error.message);
  };
  check("members", membersRes.error);
  check("payments", paymentsRes.error);
  check("recruits", pnmRes.error);
  check("events", eventsRes.error);
  check("tasks", tasksRes.error);
  check("reimbursements", reimbsRes.error);
  check("budgets", budgetsRes.error);

  const members = membersRes.data ?? [];
  const activeMemberCount = members.filter((m) =>
    ["active", "new_member"].includes(String(m.membership_status)),
  ).length;

  const eventIds = (eventsRes.data ?? []).map((e: { id: string }) => e.id);
  let rsvps: Array<{ checked_in: boolean; event_id: string }> = [];
  if (eventIds.length > 0) {
    const { data, error } = await supabase.from("event_rsvps").select("checked_in, event_id").in("event_id", eventIds);
    check("attendance", error);
    rsvps = (data ?? []) as typeof rsvps;
  }

  let waivers: Array<{ status: string; waiver_type: string; member_id: string }> | undefined;
  if (org.type === "club_sports") {
    const { data, error } = await supabase
      .from("sports_waivers")
      .select("status, waiver_type, member_id")
      .eq("org_id", orgId);
    check("waivers", error);
    waivers = (data ?? []) as typeof waivers;
  }

  const { breakdown, meta, composite, metricsUsed, metricsTotal } = computeHealthScore({
    members: members as Parameters<typeof computeHealthScore>[0]["members"],
    payments: (paymentsRes.data ?? []) as Parameters<typeof computeHealthScore>[0]["payments"],
    pnmLeads: (pnmRes.data ?? []) as Parameters<typeof computeHealthScore>[0]["pnmLeads"],
    events: (eventsRes.data ?? []) as Parameters<typeof computeHealthScore>[0]["events"],
    rsvps,
    tasks: (tasksRes.data ?? []) as Parameters<typeof computeHealthScore>[0]["tasks"],
    reimbursements: (reimbsRes.data ?? []) as Parameters<typeof computeHealthScore>[0]["reimbursements"],
    budgets: (budgetsRes.data ?? []) as Parameters<typeof computeHealthScore>[0]["budgets"],
    waivers,
    orgType: String(org.type),
    activeMemberCount,
    finance: finance.summary,
  });

  // A score with a part missing is never kept as the chapter's score.
  if (composite !== null && userId && !partial) {
    // Only the server writes the score history (migration 211), and only from
    // an officer's view: a member's reads are narrower, so their score would be
    // wrong. The snapshot is a convenience, so a failed write is logged and the
    // page still loads.
    const { data: isOfficer } = await supabase.rpc("is_org_officer", { p_org_id: orgId });
    if (isOfficer === true) {
      try {
        const service = await createServiceClient();
        const { error } = await service.from("org_health_scores").upsert({
          org_id: orgId,
          period: "current",
          computed_scores: breakdown,
          composite_score: composite,
          computed_at: new Date().toISOString(),
          updated_by: userId,
        }, { onConflict: "org_id,period" });
        if (error) console.error("[health] could not save the score snapshot", error.message);
      } catch (err) {
        console.error("[health] could not save the score snapshot", err);
      }
    }
  }

  return {
    finance: finance.summary,
    breakdown,
    meta,
    composite,
    metricsUsed,
    metricsTotal,
    activeMemberCount,
    partial,
  };
}
