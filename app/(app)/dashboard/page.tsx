import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import Link from "next/link";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { getStoredFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";
import { loadNeedsYouExtras, planNeedsYou, type NeedsYouCard } from "@/lib/dashboard-needs-you";
import { NeedsYou } from "@/components/dashboard/needs-you";
import { firstSteps, newSeat, type FirstStep, type Seat } from "@/lib/dashboard-first-day";
import { FirstDay } from "@/components/dashboard/first-day";
import type { Permission } from "@/lib/permissions";
import { loadActiveMembershipServer } from "@/lib/active-org-membership-server";
import { loadDashboardData } from "@/lib/dashboard-data";
import { isDashboardOfficer } from "@/lib/dashboard-roles";
import {
  StatCard, Card, CardHeader, Badge, ProgressBar,
  EmptyState, Alert, Avatar, Button, Section,
} from "@/components/ui";
import { DashboardPageShell } from "@/components/dashboard/dashboard-page-shell";
import {
  formatCurrency, formatDateTime, isGreekOrg, isSportsOrg, isClubOrg,
} from "@/lib/utils";
import { getProductId } from "@/lib/org-product";
import { OfficerOverview, type OverviewOwer } from "@/components/dashboard/officer-overview";
import { AttendanceTrendChart } from "@/components/dashboard/attendance-trend-chart";
import { EngagementTrendChart } from "@/components/dashboard/engagement-trend-chart";
import { UpcomingDeadlines } from "@/components/dashboard/upcoming-deadlines";
import { GettingStarted } from "@/components/dashboard/getting-started";
import { OfficerDashboardShell } from "@/components/dashboard/officer-dashboard-shell";
import { MemberHome } from "@/components/dashboard/member-home";
import { MyTodos } from "@/components/dashboard/my-todos";
import { getMemberTodos } from "@/lib/todos";
import { ViewAsToggle } from "@/components/dashboard/view-as-toggle";
import { loadNextEvent, memberBalance, VIEW_AS_MEMBER_COOKIE } from "@/lib/member-home";
import { NeedsAttention, type AttentionItem } from "@/components/dashboard/needs-attention";
import type { DashboardWidgetId } from "@/lib/dashboard-layout";
import {
  AlertTriangle, Calendar, CheckCircle2, DollarSign, FileText,
  Heart, Image as ImageIcon, Shield, TrendingUp, Trophy, Users, Zap,
} from "lucide-react";
import type { MemberProfile } from "@/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/onboarding");

  const activeMembership = await loadActiveMembershipServer(user.id);
  if (!activeMembership) redirect("/onboarding");

  const orgId = activeMembership.orgId;
  const { data: orgRow } = await supabase
    .from("organizations")
    .select("*")
    .eq("id", orgId)
    .single();

  const org = (orgRow ?? {}) as Record<string, unknown>;
  const orgType = activeMembership.orgType || String(org.type ?? "general_org");
  const product = getProductId(orgType);
  if (product === "sports") redirect("/sports");
  if (product === "club") redirect("/club");

  const myRole = String(activeMembership.role ?? "general_member");
  const reallyOfficer = isDashboardOfficer(myRole);
  // Officers can preview the member home. This only changes what Home shows.
  const viewingAsMember = reallyOfficer && (await cookies()).get(VIEW_AS_MEMBER_COOKIE)?.value === "1";
  const isOfficer = reallyOfficer && !viewingAsMember;

  // A seat handoff the president confirmed for a date that has now come is
  // carried out here, before Home reads who holds what (migration 215).
  const { error: handoffError } = await supabase.rpc("run_due_seat_handoffs", { p_org_id: orgId });
  if (handoffError) console.error("[home] could not run due seat handoffs", handoffError.message);

  const data = await loadDashboardData(supabase, {
    orgId,
    orgType,
    userId: user.id,
  });

  const {
    members, events, announcements, tasks, myProfile,
    photos, pnmLeads, sportsTrips, waivers, sportsTryouts,
    clubApplications, attendanceTrend, engagementTrend, deadlineItems,
    setupSteps, stats, health, finance, financeComplete,
  } = data;

  const { breakdown, composite } = health;
  const {
    activeCount, alumniCount, totalCollected, collectionRate,
    overdueCount, pendingReimbs, pendingReimbAmount,
    budgetUsed, budgetTotal, budgetPct, formsIncomplete, avgAttendance,
    complianceOk, totalClubHours,
  } = stats;

  // What needs an officer today, most urgent first.
  const outstanding = finance.summary.outstanding;
  const overdueTasks = tasks.filter(
    (t) => t.status !== "done" && t.status !== "cancelled" && t.due_date && new Date(t.due_date) < new Date(),
  ).length;
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const attention: AttentionItem[] = [];
  if (overdueTasks > 0) {
    attention.push({
      id: "overdue-tasks",
      title: `${overdueTasks} ${plural(overdueTasks, "task is", "tasks are")} past due`,
      href: "/tasks",
      action: "Open tasks",
      tone: "urgent",
    });
  }
  if (pendingReimbs > 0) {
    attention.push({
      id: "reimbursements",
      title: `${pendingReimbs} ${plural(pendingReimbs, "reimbursement is", "reimbursements are")} waiting for approval`,
      detail: formatCurrency(pendingReimbAmount),
      href: "/reimbursements",
      action: "Review",
      tone: "normal",
    });
  }
  if (formsIncomplete > 0) {
    attention.push({
      id: "forms",
      title: `${formsIncomplete} ${plural(formsIncomplete, "member has", "members have")} forms to finish`,
      href: "/forms",
      action: "See who",
      tone: "normal",
    });
  }
  const showGettingStarted = isOfficer && setupSteps.some((s) => !s.done);

  const memberById = new Map(members.map((m) => [m.id, m]));
  // Chapter-wide dues only for people who can read every charge.
  const owers: OverviewOwer[] = !financeComplete ? [] : finance.members
    .filter((o) => o.outstanding > 0)
    .sort((a, b) => Number(b.overdueAmount > 0) - Number(a.overdueAmount > 0) || b.outstanding - a.outstanding)
    .flatMap((o) => {
      const m = memberById.get(o.memberId);
      return m ? [{ id: m.id, name: m.full_name, src: m.profile_photo_url, owed: o.outstanding, overdue: o.overdueAmount > 0 }] : [];
    });
  const totalExpected = stats.totalExpected;

  const nextEvent = isOfficer ? null : await loadNextEvent(supabase, events[0]?.id, myProfile?.id);
  const mine = finance.members.find((m) => m.memberId === myProfile?.id);
  const balance = mine
    ? { owed: mine.outstanding, overdue: mine.overdueAmount > 0, nextDue: mine.nextDueDate }
    : memberBalance([], myProfile?.id);
  const timeZone = activeMembership.orgTimeZone;
  // One to-do list from every module, for members and officers alike.
  const todos = await getMemberTodos(supabase, { orgId, memberId: myProfile?.id ?? null, userId: user.id, role: myRole, timeZone });

  // With `officer_home` on, officers get "what needs you" cards, picked from
  // their own permissions, in place of the general list.
  let needsYou: NeedsYouCard[] | null = null;
  let firstDay: { seat: Seat; steps: FirstStep[] } | null = null;
  if (isOfficer) {
    // A switch that can't be read counts as off, as in the app layout.
    let officerHome = false;
    try {
      officerHome = resolveOrgFeatureFlags(await getStoredFeatureFlags(await createServiceClient()), [org.settings ?? {}]).officer_home === true;
    } catch (err) {
      console.error("[home] could not read feature switches", err);
    }
    const { data: perms, error: permsError } = officerHome
      ? await supabase.rpc("effective_permissions", { p_org_id: orgId })
      : { data: null, error: null };
    if (permsError) console.error("[home] could not read permissions", permsError.message);
    // Without permissions or with a failed read, keep the general list: it must never look empty by mistake.
    if (officerHome && !permsError) {
      const granted = new Set<string>((perms ?? []) as string[]);
      const can = (permission: Permission) => granted.has(permission);
      const now = new Date();
      const { failed, ...extras } = await loadNeedsYouExtras(supabase, orgId, now, can);
      firstDay = await loadFirstDay(supabase, {
        orgId,
        userId: user.id,
        timeZone: activeMembership.orgTimeZone,
        now,
        can,
        facts: {
          owers: owers.length,
          outstanding,
          pendingReimbursements: pendingReimbs,
          budgetTotal,
          upcomingEvents: events.length,
          draftEvents: failed ? 0 : extras.heldEvents.filter((e) => e.status === "draft" && !e.awaiting_risk_approval).length,
          heldForRisk: failed ? 0 : extras.heldEvents.filter((e) => e.awaiting_risk_approval).length,
          activeRecruits: pnmLeads.filter((p) => !["accepted", "declined", "removed"].includes(p.status)).length,
        },
      });
      needsYou = failed ? null : planNeedsYou(
        {
          now,
          timeZone: activeMembership.orgTimeZone,
          actor: { userId: user.id, role: myRole },
          ...extras,
          dues: financeComplete ? { overduePeople: overdueCount, overdueAmount: finance.members.reduce((sum, m) => sum + m.overdueAmount, 0) } : null,
          tasks,
          formsIncomplete,
        },
        can,
      );
    }
  }

  return (
    <DashboardPageShell
      product="greek"
      title="Home"
      orgName={String(org.name)}
      isOfficer={isOfficer}
      action={
        isOfficer ? (
          <div className="flex flex-wrap items-center gap-2">
            <ViewAsToggle viewingAsMember={false} />
            <Button asChild variant="primary">
              {owers.length > 0 ? (
                <Link href="/payments">Collect from {owers.length} {owers.length === 1 ? "member" : "members"}</Link>
              ) : (
                <Link href="/events/new">New event</Link>
              )}
            </Button>
          </div>
        ) : viewingAsMember ? (
          <ViewAsToggle viewingAsMember />
        ) : undefined
      }
    >
      {!isOfficer && (
        <MemberHome
          profile={myProfile}
          balance={balance}
          nextEvent={nextEvent}
          laterEvents={nextEvent ? events.slice(1, 4) : events.slice(0, 3)}
          todos={todos}
          announcements={announcements}
          photos={photos.filter((p) => p.status === "approved").map((p) => ({ id: String(p.id), url: String(p.url), caption: p.caption ? String(p.caption) : null }))}
        />
      )}

      {isOfficer && (
        <OfficerOverview
          showDues={financeComplete}
          collected={totalCollected}
          expected={totalExpected}
          outstanding={outstanding}
          owers={owers}
          overdueCount={overdueCount}
          events={events}
          announcements={announcements}
          health={composite}
          timeZone={timeZone}
        />
      )}

      {isOfficer && firstDay && <FirstDay seatTitle={firstDay.seat.title} steps={firstDay.steps} />}

      {isOfficer && needsYou && (
        <NeedsYou
          orgId={orgId}
          cards={needsYou}
          people={members
            // Only people with an account can see a task in their to-dos.
            .filter((m) => m.user_id && (m.membership_status === "active" || m.membership_status === "new_member"))
            .map((m) => ({ id: m.id, name: m.full_name, src: m.profile_photo_url }))}
          nextEvent={events[0] ? { id: events[0].id, title: events[0].title, startsAt: events[0].starts_at } : null}
          timeZone={timeZone}
        />
      )}

      {isOfficer && !needsYou && <NeedsAttention items={attention} />}

      {isOfficer && <MyTodos todos={todos} limit={5} />}

      {showGettingStarted && <GettingStarted steps={setupSteps} />}

      {isOfficer ? (
        <OfficerDashboardShell
          orgId={orgId}
          widgets={{
            deadlines: <UpcomingDeadlines items={deadlineItems} />,
            stats_secondary: (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <StatCard title="Alumni" value={alumniCount} icon={<Users size={18} />} />
                  <StatCard title="Pending reimbursements" value={pendingReimbs} delta={formatCurrency(pendingReimbAmount)} deltaType={pendingReimbs > 0 ? "down" : "neutral"} icon={<DollarSign size={18} />} />
                  <StatCard title="Budget used" value={budgetTotal > 0 ? `${budgetPct}%` : "—"} delta={budgetTotal > 0 ? `${formatCurrency(budgetUsed)} of ${formatCurrency(budgetTotal)}` : "No budget set"} deltaType={budgetPct > 90 ? "down" : "neutral"} icon={<TrendingUp size={18} />} />
                  <StatCard title="Forms incomplete" value={formsIncomplete} deltaType={formsIncomplete > 0 ? "down" : "up"} icon={<FileText size={18} />} />
                </div>
                {!complianceOk && (
                  <Alert
                    type="warning"
                    title="Compliance attention needed"
                    description={[
                      `${formsIncomplete} members with incomplete forms`,
                      ...(financeComplete ? [`${overdueCount} members overdue on dues`] : []),
                      `${pendingReimbs} pending reimbursements`,
                    ].join(" · ")}
                  />
                )}
              </>
            ),
            health: (
              <Card>
                <CardHeader title="Health score" icon={<Heart size={16} />} action={<Link href="/health" className="text-xs text-greek-600 hover:underline">Details</Link>} />
                <div className="space-y-3">
                  {Object.entries(breakdown).map(([key, val]) => (
                    typeof val === "number" && (
                      <ProgressBar
                        key={key}
                        value={val}
                        label={key.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase())}
                        color={val >= 80 ? "green" : val >= 60 ? "yellow" : "red"}
                        size="sm"
                      />
                    )
                  ))}
                  {composite === null && (
                    <p className="text-xs text-muted-foreground">Add dues, events, or a budget to calculate health score.</p>
                  )}
                </div>
              </Card>
            ),
            compliance: (
              <Card>
                <CardHeader title="Compliance status" icon={<Shield size={16} />} action={<Link href="/forms" className="text-xs text-greek-600 hover:underline">Forms</Link>} />
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { label: "Forms complete", ok: formsIncomplete === 0, detail: formsIncomplete === 0 ? "All members current" : `${formsIncomplete} incomplete` },
                    ...(financeComplete ? [{ label: "Dues current", ok: overdueCount === 0, detail: overdueCount === 0 ? "No overdue" : `${overdueCount} overdue` }] : []),
                    { label: "Reimbursements", ok: pendingReimbs === 0, detail: pendingReimbs === 0 ? "None pending" : `${pendingReimbs} pending` },
                    { label: "Budget", ok: budgetPct <= 90 || budgetTotal === 0, detail: budgetTotal > 0 ? `${budgetPct}% used` : "Not configured" },
                  ].map((item) => (
                    <div key={item.label} className={`p-3 rounded-lg border ${item.ok ? "border-green-200 bg-green-50/50 dark:bg-green-950/10" : "border-yellow-200 bg-yellow-50/50 dark:bg-yellow-950/10"}`}>
                      <div className="flex items-center gap-2 mb-1">
                        {item.ok ? <CheckCircle2 size={14} className="text-green-600" /> : <AlertTriangle size={14} className="text-yellow-600" />}
                        <p className="text-sm font-medium">{item.label}</p>
                      </div>
                      <p className="text-xs text-muted-foreground">{item.detail}</p>
                    </div>
                  ))}
                </div>
              </Card>
            ),
            attendance_chart: <AttendanceTrendChart points={attendanceTrend} />,
            engagement_chart: <EngagementTrendChart points={engagementTrend} />,
            officer_tasks: (
              <Section title="Open tasks" count={tasks.length} action={<Link href="/tasks" className="text-xs font-medium text-muted no-underline hover:text-foreground">All tasks</Link>}>
                {tasks.length === 0 ? (
                  <EmptyState title="No open tasks" />
                ) : (
                  <ul className="m-0 list-none p-0">
                    {tasks.map((t) => {
                      const isOverdue = Boolean(t.due_date && new Date(t.due_date) < new Date());
                      return (
                        <li key={t.id}>
                          <Link href="/tasks" className="flex min-h-11 items-center gap-3 border-b border-border py-2 text-sm no-underline transition-colors duration-fast hover:bg-bg-subtle">
                            {t.assignee_name ? <Avatar name={t.assignee_name} size="xs" /> : <span aria-hidden className="h-6 w-6 shrink-0 rounded-full border border-dashed border-border-strong" />}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate font-medium text-foreground">{t.title}</span>
                              <span className="block truncate text-xs text-muted">{t.assignee_name ?? "Nobody assigned"}</span>
                            </span>
                            {t.due_date ? <Badge label={isOverdue ? "Overdue" : formatDateTime(t.due_date)} color={isOverdue ? "red" : "gray"} className="shrink-0" /> : null}
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Section>
            ),
            photos: (
              <Card>
                <CardHeader title="Recent photo activity" icon={<ImageIcon size={16} aria-hidden />} action={<Link href="/social" className="text-xs text-greek-600 hover:underline">Social hub</Link>} />
                {photos.length === 0 ? (
                  <EmptyState icon={<ImageIcon size={20} aria-hidden />} title="No recent photos" description="Upload event photos from the Social page." />
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {photos.map((p) => (
                      <div key={String(p.id)} className="relative aspect-square rounded-lg overflow-hidden bg-surface-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={String(p.url)} alt={String(p.caption ?? "Event photo")} className="w-full h-full object-cover" />
                        <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/60 to-transparent p-2">
                          <Badge label={String(p.status)} color={p.status === "approved" ? "green" : "yellow"} className="text-[10px]" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            ),
            chapter_links: isGreekOrg(orgType) ? (
              <Card>
                <CardHeader title="Chapter dashboard" icon={<Zap size={16} />} />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                  <StatCard title="PNM pipeline" value={pnmLeads.filter((p) => !["accepted", "declined", "removed"].includes(p.status)).length} icon={<Zap size={16} />} />
                  <StatCard title="Bids extended" value={pnmLeads.filter((p) => p.status === "bid_extended").length} icon={<Heart size={16} />} />
                  <StatCard title="Engagement" value={`${avgAttendance}%`} icon={<TrendingUp size={16} />} />
                  <StatCard title="Members" value={activeCount} icon={<Users size={16} />} />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { href: "/pnm", label: "PNM Recruitment" },
                    { href: "/social", label: "Photos & posts" },
                    { href: "/risk", label: "Risk" },
                    { href: "/nme", label: "New Members" },
                    { href: "/standards", label: "Standards" },
                    { href: "/alumni", label: "Alumni CRM" },
                    { href: "/philanthropy", label: "Philanthropy" },
                  ].map((link) => (
                    <Link key={link.href} href={link.href} className="text-sm font-medium text-greek-600 hover:underline p-2 rounded-lg hover:bg-surface-1">
                      {link.label} →
                    </Link>
                  ))}
                </div>
              </Card>
            ) : null,
          } satisfies Partial<Record<DashboardWidgetId, ReactNode>>}
        />
      ) : null}

      {isSportsOrg(orgType) && (
        <Card>
          <CardHeader title="Team snapshot" icon={<Trophy size={16} />} action={<Link href="/sports" className="text-xs text-sports-600 hover:underline">Team home</Link>} />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <StatCard title="Injured players" value={members.filter((m) => (m as MemberProfile & { is_injured?: boolean }).is_injured).length} icon={<AlertTriangle size={16} />} />
            <StatCard title="Waivers complete" value={waivers.filter((w) => w.status === "completed").length} delta={`${waivers.length} total`} icon={<Shield size={16} />} />
            <StatCard title="Travel trips" value={sportsTrips.length} icon={<Calendar size={16} />} />
            <StatCard title="Tryout candidates" value={sportsTryouts.filter((t) => !["accepted", "cut"].includes(t.status)).length} icon={<Trophy size={16} />} />
          </div>
        </Card>
      )}

      {isClubOrg(orgType) && (
        <Card>
          <CardHeader title="Club snapshot" icon={<Users size={16} />} action={<Link href="/club" className="text-xs text-club-600 hover:underline">Club home</Link>} />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
            <StatCard title="Active members" value={members.filter((m) => m.membership_status === "active" || m.membership_status === "new_member").length} icon={<Users size={16} />} />
            <StatCard title="Membership apps" value={clubApplications.filter((a) => a.status === "applied").length} icon={<Zap size={16} />} />
            <StatCard title="Service hours" value={totalClubHours.toFixed(1)} icon={<Heart size={16} />} />
            {financeComplete && <StatCard title="Collection rate" value={`${collectionRate}%`} icon={<DollarSign size={16} />} />}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { href: "/club/membership", label: "Membership" },
              { href: "/club/committees", label: "Committees" },
              { href: "/club/service-hours", label: "Service hours" },
              { href: "/philanthropy", label: "Fundraising" },
              { href: "/social", label: "Photos & updates" },
              { href: "/events", label: "Events" },
            ].map((link) => (
              <Link key={link.href} href={link.href} className="text-sm font-medium text-club-600 hover:underline p-2 rounded-lg hover:bg-surface-1">
                {link.label} →
              </Link>
            ))}
          </div>
        </Card>
      )}
    </DashboardPageShell>
  );
}

type HomeDb = Awaited<ReturnType<typeof createClient>>;

/**
 * For an officer in their first 30 days in a seat: up to three real first
 * steps. A failed read just leaves the section out; it never stands in for
 * anything else on Home.
 */
async function loadFirstDay(
  supabase: HomeDb,
  input: {
    orgId: string;
    userId: string;
    timeZone: string;
    now: Date;
    can: (permission: Permission) => boolean;
    facts: Omit<Parameters<typeof firstSteps>[1], "seatTasks">;
  },
): Promise<{ seat: Seat; steps: FirstStep[] } | null> {
  const { data: holders, error } = await supabase
    .from("org_position_holders")
    .select("starts_on, created_at, org_positions(key, title)")
    .eq("org_id", input.orgId)
    .eq("user_id", input.userId)
    .is("ends_on", null);
  if (error) {
    console.error("[home] could not read seats", error.message);
    return null;
  }
  const seats: Seat[] = (holders ?? []).flatMap((row) => {
    const position = (Array.isArray(row.org_positions) ? row.org_positions[0] : row.org_positions) as { key?: string; title?: string } | null;
    const since = String(row.starts_on ?? row.created_at ?? "");
    return position?.key && position.title && since ? [{ key: position.key, title: position.title, since }] : [];
  });
  const seat = newSeat(seats, input.timeZone, input.now);
  if (!seat) return null;

  const { count, error: taskError } = await supabase
    .from("tasks")
    .select("id", { count: "exact", head: true })
    .eq("org_id", input.orgId)
    .eq("assigned_position", seat.key)
    .not("status", "in", "(done,cancelled)");
  if (taskError) console.error("[home] could not count the seat's tasks", taskError.message);

  const steps = firstSteps(seat, { ...input.facts, seatTasks: taskError ? 0 : count ?? 0 }, input.can);
  return steps.length > 0 ? { seat, steps } : null;
}
