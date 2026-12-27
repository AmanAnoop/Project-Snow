import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadDuesTotals, loadMoneyLedger } from "@/lib/finance-totals";
import { formatCurrency } from "@/lib/utils";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import { collectPages } from "@/lib/cron-auth";

/** The numbers Dues and the budget show. Null for someone who may only see their own charges. Throws when a read fails. */
async function loadDuesTotalsForReport(supabase: SupabaseClient, orgId: string) {
  const access = await supabase.rpc("can_view_org_payments", { p_org_id: orgId });
  if (access.error) throw access.error;
  if (access.data !== true) return null;
  const [dues, ledger] = await Promise.all([loadDuesTotals(supabase, orgId), loadMoneyLedger(supabase, orgId)]);
  return { outstanding: dues.outstanding, received: ledger.totalCollected };
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to open reports." }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("orgId");
  if (!orgId) return NextResponse.json({ error: "Choose a chapter." }, { status: 400 });
  const denied = await requirePermission(supabase, orgId, "view_reports");
  if (denied) return denied;
  const { data, error } = await supabase.rpc("effective_permissions", { p_org_id: orgId });
  if (error) return NextResponse.json({ error: "Couldn't check your access. Try again." }, { status: 503 });
  const grants = new Set(data ?? []);
  const financeAccess = ["manage_budget", "manage_payments", "view_payments"].some((grant) => grants.has(grant));
  try {
    const reimbursementQuery = supabase.from("reimbursements").select("id", { count: "exact", head: true })
      .eq("org_id", orgId).in("status", ["submitted", "needs_info"]);
    if (!financeAccess) reimbursementQuery.eq("submitted_by", user.id);

    const [org, money, reimbs, events, rsvps, pnm, tasks, expenses, members, photos] = await Promise.all([
      supabase.from("organizations").select("name, type").eq("id", orgId).single(),
      loadDuesTotalsForReport(supabase, orgId),
      reimbursementQuery,
      supabase.from("events").select("id", { count: "exact", head: true }).eq("org_id", orgId).neq("status", "cancelled"),
      supabase.from("event_rsvps").select("id, events!inner(org_id)", { count: "exact", head: true })
        .eq("events.org_id", orgId).eq("checked_in", true),
      collectPages((first, last) => supabase.from("pnm_leads").select("status")
        .eq("org_id", orgId).neq("status", "removed").order("id").range(first, last)),
      collectPages((first, last) => supabase.from("tasks").select("status")
        .eq("org_id", orgId).neq("status", "cancelled").order("id").range(first, last)),
      financeAccess
        ? collectPages((first, last) => supabase.from("budget_lines").select("actual, budgets!inner(org_id,archived_at)")
          .eq("budgets.org_id", orgId).is("budgets.archived_at", null).eq("type", "expense").order("id").range(first, last))
        : [],
      collectPages((first, last) => supabase.from("member_profiles").select("attendance_rate")
        .eq("org_id", orgId).in("membership_status", ["active", "new_member"]).order("id").range(first, last)),
      supabase.from("photos").select("id", { count: "exact", head: true }).eq("org_id", orgId).eq("status", "approved"),
    ]);
    if (org.error || reimbs.error || events.error || rsvps.error || photos.error) throw new Error();

    const tasksDone = tasks.filter((task) => task.status === "done").length;
    const avgAttendance = members.length
      ? Math.round(members.reduce((sum, member) => sum + Number(member.attendance_rate ?? 0), 0) / members.length)
      : 0;
    const summary = {
      totalRevenue: money?.received ?? null,
      totalExpenses: financeAccess ? expenses.reduce((sum, line) => sum + Number(line.actual ?? 0), 0) : null,
      unpaidBalances: money?.outstanding ?? null,
      avgAttendance,
      pnmConversion: pnm.length ? Math.round(pnm.filter((lead) => lead.status === "accepted").length / pnm.length * 100) : null,
      taskCompletion: tasks.length ? Math.round(tasksDone / tasks.length * 100) : 100,
      eventsHosted: events.count ?? 0,
      approvedPhotos: photos.count ?? 0,
      pendingReimbursements: reimbs.count ?? 0,
      totalCheckIns: rsvps.count ?? 0,
    };
    const rows = [{
      "Total Revenue": summary.totalRevenue ?? "N/A",
      "Total Expenses": summary.totalExpenses ?? "N/A",
      "Unpaid Balances": summary.unpaidBalances ?? "N/A",
      "Avg Attendance %": summary.avgAttendance,
      "Events Hosted": summary.eventsHosted,
      "Task Completion %": summary.taskCompletion,
      "PNM Conversion %": summary.pnmConversion ?? "N/A",
      "Approved Photos": summary.approvedPhotos,
      "Pending Reimbursements": summary.pendingReimbursements,
      "Total Check-ins": summary.totalCheckIns,
    }];

    return NextResponse.json({
      rows,
      orgName: org.data.name,
      orgType: org.data.type,
      generatedAt: new Date().toISOString(),
      summary,
      attendanceTrend: avgAttendance >= 75 ? "Strong" : avgAttendance >= 50 ? "Moderate" : "Needs improvement",
      recommendations: [
        ...(money ? [money.outstanding > 0 ? `Collect ${formatCurrency(money.outstanding)} in outstanding dues before next semester.` : "Dues collection is on track."] : []),
        avgAttendance < 75 ? "Focus on attendance incentives and required event reminders." : "Attendance is healthy.",
        tasksDone < tasks.length * 0.8 ? "Close open officer tasks before officer transition." : "Officer tasks largely complete.",
        "Review vendor notes and transition binders for incoming officers.",
      ],
      lessonsLearned: "Export this report and add chapter-specific lessons in the Officer Transition binder.",
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "The report could not be loaded." }, { status: 500 });
  }
}
