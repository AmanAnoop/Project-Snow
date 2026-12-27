import type { SupabaseClient } from "@supabase/supabase-js";
import { isPastDateKey } from "@/lib/datetime";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import type { computeHealthScore } from "@/lib/health-score";
import { loadHealthScoreForOrg } from "@/lib/health-data";
import { loadFinanceSnapshot, type FinanceSnapshot } from "@/lib/metrics/finance";
import { loadOrgMetrics } from "@/lib/metrics/org";
import type { DeadlineItem } from "@/components/dashboard/upcoming-deadlines";
import { attachPhotoDisplayUrls } from "@/lib/photo-access";
import { isClubOrg, isGreekOrg, isSportsOrg, formatDate } from "@/lib/utils";
import { filterRosterMembers, MEMBER_PUBLIC_COLUMNS } from "@/lib/member-filters";
import { enrichMemberPhotos } from "@/lib/member-photo";
import type {
  Announcement,
  Event,
  MemberProfile,
  Payment,
  Task,
} from "@/types";

export interface SetupStep {
  id: string;
  label: string;
  description: string;
  href: string;
  done: boolean;
}

export interface DashboardLoadParams {
  orgId: string;
  orgType: string;
  userId: string;
}

export interface DashboardData {
  /** Shared dues ledger (org_finance_summary + member_balances). */
  finance: FinanceSnapshot;
  /**
   * True only when this person may read every charge in the chapter
   * (can_view_org_payments, migration 097). Otherwise the ledger counts only
   * what they can see, so chapter-wide dues totals must not be shown.
   */
  financeComplete: boolean;
  /** Reads that failed, so a screen doesn't treat their empty lists as facts. */
  readFailed: { events: boolean; budgets: boolean };
  members: MemberProfile[];
  events: Event[];
  payments: Payment[];
  announcements: Announcement[];
  tasks: Task[];
  myTasks: Task[];
  myProfile: MemberProfile | null;
  budgets: Array<{ budget_lines?: Array<{ budgeted: number; actual: number; type: string }> }>;
  photos: Array<Record<string, unknown>>;
  pnmLeads: Array<{ status: string }>;
  sportsTrips: Array<{ id: string; title: string; status: string }>;
  waivers: Array<{ status: string; waiver_type?: string; member_id?: string }>;
  sportsTryouts: Array<{ id: string; status: string }>;
  clubApplications: Array<{ id: string; status: string }>;
  clubHours: Array<{ hours: number; verified: boolean }>;
  attendanceTrend: Array<{ label: string; rate: number; checkedIn: number; total: number }>;
  engagementTrend: Array<{ label: string; photos: number; announcements: number }>;
  deadlineItems: DeadlineItem[];
  setupSteps: SetupStep[];
  stats: {
    activeCount: number;
    newMembers: number;
    alumniCount: number;
    totalExpected: number;
    totalCollected: number;
    collectionRate: number;
    overdueCount: number;
    unpaidMembers: number;
    pendingReimbs: number;
    pendingReimbAmount: number;
    budgetUsed: number;
    budgetTotal: number;
    budgetPct: number;
    formsIncomplete: number;
    avgAttendance: number;
    tasksDue: number;
    complianceIssues: number;
    complianceOk: boolean;
    totalClubHours: number;
  };
  health: {
    breakdown: ReturnType<typeof computeHealthScore>["breakdown"];
    composite: number | null;
    metricsUsed: number;
  };
}

interface HomeTrends {
  engagement: Array<{ week_start: string; photos: number; announcements: number }>;
  attendance: Array<{ event_id: string; title: string; starts_at: string; total: number; checked_in: number }>;
  events_total: number;
}

/** Turns the home_trends counts (migration 217) into chart points. */
export function trendPoints(trends: HomeTrends | null) {
  const attendanceTrend = (trends?.attendance ?? []).map((e) => {
    const total = Number(e.total) || 0;
    const checkedIn = Number(e.checked_in) || 0;
    return {
      label: formatDate(e.starts_at, "MMM d"),
      rate: total > 0 ? Math.round((checkedIn / total) * 100) : 0,
      checkedIn,
      total,
    };
  });
  const engagementTrend = (trends?.engagement ?? []).map((w) => ({
    // A plain date: noon keeps it on the same day in every time zone.
    label: formatDate(`${w.week_start}T12:00:00`, "MMM d"),
    photos: Number(w.photos) || 0,
    announcements: Number(w.announcements) || 0,
  }));
  return { attendanceTrend, engagementTrend };
}

function buildDeadlineItems(
  tasks: Task[],
  paymentRows: Array<{
    id: string;
    amount: number;
    paid_amount: number;
    status: string;
    due_date: string | null;
    payment_items?: { title: string } | { title: string }[] | null;
  }>,
  members: MemberProfile[],
  timeZone: string,
): DeadlineItem[] {
  const nowMs = Date.now();
  const items: DeadlineItem[] = [];

  for (const t of tasks) {
    if (!t.due_date) continue;
    items.push({
      id: t.id,
      kind: "task",
      title: t.title,
      dueAt: t.due_date,
      href: "/tasks",
      meta: t.assignee_name ?? undefined,
      overdue: new Date(t.due_date).getTime() < nowMs,
    });
  }

  for (const pay of paymentRows) {
    if (!pay.due_date || pay.status === "paid" || pay.status === "cancelled") continue;
    const remaining = Number(pay.amount) - Number(pay.paid_amount);
    if (remaining <= 0) continue;
    const item = pay.payment_items;
    const title =
      (Array.isArray(item) ? item[0]?.title : item?.title) ?? "Payment due";
    items.push({
      id: pay.id,
      kind: "payment",
      title,
      dueAt: pay.due_date,
      href: "/payments",
      meta: `$${remaining.toFixed(0)} remaining`,
      overdue: pay.status === "overdue" || isPastDateKey(pay.due_date, timeZone),
    });
  }

  for (const m of members) {
    if (m.forms_required <= 0 || m.forms_completed >= m.forms_required) continue;
    const dueAt = new Date(nowMs + 14 * 86400000).toISOString();
    items.push({
      id: m.id,
      kind: "form",
      title: `${m.full_name} — forms incomplete`,
      dueAt,
      href: `/roster/${m.id}`,
      meta: `${m.forms_completed}/${m.forms_required} completed`,
    });
  }

  return items;
}

function buildSetupSteps(
  members: MemberProfile[],
  allEventsCount: number,
  payments: Payment[],
  announcements: Announcement[],
  budgets: DashboardData["budgets"],
): SetupStep[] {
  const hasBudget = budgets.some((b) => (b.budget_lines?.length ?? 0) > 0);
  return [
    {
      id: "roster",
      label: "Build your roster",
      description: members.length < 2 ? "Invite members to join your org" : "Roster has members",
      href: "/roster",
      done: members.length >= 2,
    },
    {
      id: "events",
      label: "Schedule an event",
      description: "Create your first chapter or team event",
      href: "/events/new",
      done: allEventsCount > 0,
    },
    {
      id: "dues",
      label: "Set up dues",
      description: "Create a charge so members can pay online",
      href: "/payments",
      done: payments.length > 0,
    },
    {
      id: "comms",
      label: "Post an announcement",
      description: "Keep everyone in the loop from Comms",
      href: "/comms",
      done: announcements.length > 0,
    },
    {
      id: "budget",
      label: "Create a budget",
      description: "Track spending against your chapter plan",
      href: "/finance",
      done: hasBudget,
    },
  ];
}

/** Load all dashboard queries and derived metrics for the Greek/general home page. */
export async function loadDashboardData(
  supabase: SupabaseClient,
  { orgId, orgType, userId }: DashboardLoadParams,
): Promise<DashboardData> {
  const nowIso = new Date().toISOString();

  // One wave of reads. The shared counts (org_metrics), the dues ledger and the
  // health score start with everything else instead of after it, and the
  // trend charts are counted in the database (home_trends) instead of loading
  // every photo, announcement and RSVP row.
  const [
    membersRes,
    eventsRes,
    paymentRowsRes,
    announcementsRes,
    tasksRes,
    myAssigneesRes,
    budgetsRes,
    photosRes,
    pnmRes,
    tripsRes,
    waiversRes,
    tryoutsRes,
    clubMembershipRes,
    clubServiceRes,
    trendsRes,
    metrics,
    financeSnapshot,
    healthResult,
    financeAccessRes,
  ] = await Promise.all([
    supabase
      .from("member_profiles")
      .select(MEMBER_PUBLIC_COLUMNS)
      .eq("org_id", orgId)
      .order("full_name"),
    supabase
      .from("events")
      .select("id, title, type, starts_at, location, status")
      .eq("org_id", orgId)
      .gte("starts_at", nowIso)
      .order("starts_at")
      .limit(5),
    supabase
      .from("payments")
      .select("id, member_id, amount, paid_amount, status, due_date, payment_items(title)")
      .eq("org_id", orgId),
    supabase
      .from("announcements")
      .select("id, title, body, author_name, created_at, pinned")
      .eq("org_id", orgId)
      .order("pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("tasks")
      .select("id, title, status, priority, due_date, assignee_name, assigned_to")
      .eq("org_id", orgId)
      .neq("status", "done")
      .neq("status", "cancelled")
      .order("due_date", { ascending: true })
      .limit(8),
    supabase.from("task_assignees").select("task_id").eq("user_id", userId),
    supabase
      .from("budgets")
      .select("*, budget_lines(*)")
      .eq("org_id", orgId)
      .is("event_id", null)
      .order("created_at", { ascending: false })
      .limit(1),
    supabase
      .from("photos")
      .select("id, url, storage_path, caption, uploader_name, created_at, status")
      .eq("org_id", orgId)
      .order("created_at", { ascending: false })
      .limit(4),
    isGreekOrg(orgType)
      ? supabase.from("pnm_leads").select("status").eq("org_id", orgId)
      : Promise.resolve({ data: [] }),
    isSportsOrg(orgType)
      ? supabase.from("sports_travel_trips").select("id, title, status").eq("org_id", orgId).limit(3)
      : Promise.resolve({ data: [] }),
    isSportsOrg(orgType)
      ? supabase
          .from("sports_waivers")
          .select("status, waiver_type, member_id")
          .eq("org_id", orgId)
      : Promise.resolve({ data: [] }),
    isSportsOrg(orgType)
      ? supabase.from("sports_tryouts").select("id, status").eq("org_id", orgId)
      : Promise.resolve({ data: [] }),
    isClubOrg(orgType)
      ? supabase.from("club_membership_applications").select("id, status").eq("org_id", orgId)
      : Promise.resolve({ data: [] }),
    isClubOrg(orgType)
      ? supabase.from("club_service_hours").select("hours, verified").eq("org_id", orgId)
      : Promise.resolve({ data: [] }),
    supabase.rpc("home_trends", { p_org_id: orgId }),
    loadOrgMetrics(supabase, orgId),
    loadFinanceSnapshot(supabase, orgId),
    loadHealthScoreForOrg(supabase, orgId),
    supabase.rpc("can_view_org_payments", { p_org_id: orgId }),
  ]);
  const financeComplete = !financeAccessRes.error && financeAccessRes.data === true;

  // The caller's own roster row comes from the full member list.
  const rosterData = (membersRes.data ?? []) as unknown as Array<MemberProfile & { user_id?: string | null }>;
  const myRow = rosterData
    .find((m) => m.user_id === userId) ?? null;

  // Account avatars are attached in a second query. The roster has no
  // foreign key to profiles, so embedding them made the whole roster query
  // fail and the dashboard showed zero members.
  {
    type WithAvatar = { user_id?: string | null; profiles?: { avatar_url?: string | null } | null };
    const rosterRows = rosterData as unknown as WithAvatar[];
    const userIds = [...new Set(rosterRows.map((m) => m.user_id).filter(Boolean))] as string[];
    if (userIds.length > 0) {
      const { data: avatarRows } = await supabase.from("profiles").select("id, avatar_url").in("id", userIds);
      const avatars = new Map((avatarRows ?? []).map((r) => [String(r.id), r.avatar_url as string | null]));
      for (const m of rosterRows) if (m.user_id) m.profiles = { avatar_url: avatars.get(m.user_id) ?? null };
    }
  }

  const members = enrichMemberPhotos(
    filterRosterMembers(rosterData as MemberProfile[]),
  );
  const events = (eventsRes.data ?? []) as Event[];
  const paymentRows = (paymentRowsRes.data ?? []) as Parameters<
    typeof buildDeadlineItems
  >[1];
  const payments = paymentRows as unknown as Payment[];
  const announcements = (announcementsRes.data ?? []) as Announcement[];
  const tasks = (tasksRes.data ?? []) as Task[];
  const assigneeTaskIds = new Set(
    ((myAssigneesRes.data ?? []) as Array<{ task_id: string }>).map((r) => String(r.task_id)),
  );
  let myTasks = tasks.filter(
    (t) =>
      (t as Task & { assigned_to?: string }).assigned_to === userId ||
      assigneeTaskIds.has(t.id),
  );
  const missingIds = [...assigneeTaskIds].filter((id) => !myTasks.some((t) => t.id === id));
  if (missingIds.length > 0) {
    const { data: extraTasks } = await supabase
      .from("tasks")
      .select("id, title, status, priority, due_date, assignee_name, assigned_to")
      .eq("org_id", orgId)
      .in("id", missingIds)
      .neq("status", "done")
      .neq("status", "cancelled");
    myTasks = [...myTasks, ...((extraTasks ?? []) as Task[])];
    myTasks.sort((a, b) => {
      if (!a.due_date) return 1;
      if (!b.due_date) return -1;
      return new Date(a.due_date).getTime() - new Date(b.due_date).getTime();
    });
    myTasks = myTasks.slice(0, 6);
  }

  const budgets = (budgetsRes.data ?? []) as DashboardData["budgets"];
  const photosRaw = (photosRes.data ?? []) as Array<Record<string, unknown>>;
  const photosResolved = await attachPhotoDisplayUrls(
    supabase,
    photosRaw as Array<{ url?: string; storage_path?: string }>,
  );
  const photos = photosResolved.map((p) => ({
    ...p,
    url: p.display_url ?? p.url,
  })) as Array<Record<string, unknown>>;
  const pnmLeads = (pnmRes.data ?? []) as Array<{ status: string }>;
  const sportsTrips = (tripsRes.data ?? []) as DashboardData["sportsTrips"];
  const waivers = (waiversRes.data ?? []) as DashboardData["waivers"];
  const sportsTryouts = (tryoutsRes.data ?? []) as DashboardData["sportsTryouts"];
  const clubApplications = (clubMembershipRes.data ?? []) as DashboardData["clubApplications"];
  const clubHours = (clubServiceRes.data ?? []) as DashboardData["clubHours"];
  const myProfile = myRow ? enrichMemberPhotos([myRow])[0] : null;

  if (trendsRes.error) console.error("[home] trend counts failed", trendsRes.error.message);
  const trends = (trendsRes.data ?? null) as HomeTrends | null;
  const { attendanceTrend, engagementTrend } = trendPoints(trends);
  const eventsTotal = Number(trends?.events_total ?? 0);

  const deadlineItems = buildDeadlineItems(tasks, paymentRows, members, await loadOrgTimeZone(supabase, orgId));

  // Member counts, reimbursements and dues come from the shared metrics layer,
  // the same numbers the Dues, Admin and Health pages show.
  const activeCount = metrics.membersActive;
  const newMembers = metrics.membersNew;
  const alumniCount = metrics.membersAlumni;

  const finance = financeSnapshot.summary;
  const totalExpected = finance.charged;
  const totalCollected = finance.collected;
  const collectionRate = finance.collectionRate ?? 0;
  const overdueCount = finance.membersOverdue;
  const unpaidMembers = finance.membersOwing;

  const pendingReimbCount = metrics.reimbursementsPending;
  const pendingReimbAmount = metrics.reimbursementsPendingAmount;

  const budgetLines = budgets[0]?.budget_lines ?? [];
  const expenseLines = budgetLines.filter((l) => l.type === "expense");
  const budgetUsed = expenseLines.reduce((s, l) => s + Number(l.actual), 0);
  const budgetTotal = expenseLines.reduce((s, l) => s + Number(l.budgeted), 0);
  const budgetPct = budgetTotal > 0 ? Math.round((budgetUsed / budgetTotal) * 100) : 0;

  const formsIncomplete = members.filter(
    (m) => m.forms_required > 0 && m.forms_completed < m.forms_required,
  ).length;

  const avgAttendance =
    members.length > 0
      ? Math.round(members.reduce((s, m) => s + m.attendance_rate, 0) / members.length)
      : 0;

  const breakdown = "error" in healthResult ? {} : healthResult.breakdown;
  const composite = "error" in healthResult ? null : healthResult.composite;
  const metricsUsed = "error" in healthResult ? 0 : healthResult.metricsUsed;

  const tasksDue = tasks.filter(
    (t) => t.due_date && new Date(t.due_date) <= new Date(Date.now() + 3 * 86400000),
  ).length;

  const complianceIssues = formsIncomplete + (financeComplete ? overdueCount : 0) + pendingReimbCount;
  const totalClubHours = clubHours.reduce((s, h) => s + Number(h.hours), 0);

  const setupSteps = buildSetupSteps(
    members,
    eventsTotal,
    payments,
    announcements,
    budgets,
  );

  return {
    finance: financeSnapshot,
    financeComplete,
    readFailed: { events: Boolean(eventsRes.error), budgets: Boolean(budgetsRes.error) },
    members,
    events,
    payments,
    announcements,
    tasks,
    myTasks,
    myProfile,
    budgets,
    photos,
    pnmLeads,
    sportsTrips,
    waivers,
    sportsTryouts,
    clubApplications,
    clubHours,
    attendanceTrend,
    engagementTrend,
    deadlineItems,
    setupSteps,
    stats: {
      activeCount,
      newMembers,
      alumniCount,
      totalExpected,
      totalCollected,
      collectionRate,
      overdueCount,
      unpaidMembers,
      pendingReimbs: pendingReimbCount,
      pendingReimbAmount,
      budgetUsed,
      budgetTotal,
      budgetPct,
      formsIncomplete,
      avgAttendance,
      tasksDue,
      complianceIssues,
      complianceOk: complianceIssues === 0,
      totalClubHours,
    },
    health: { breakdown, composite, metricsUsed },
  };
}
