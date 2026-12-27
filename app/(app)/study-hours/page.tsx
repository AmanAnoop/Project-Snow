"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { competitionRanks } from "@/lib/ranking";
import { BookOpen, CheckCircle2, ChevronLeft, ChevronRight, Clock, Plus, Target, Trophy } from "lucide-react";
import toast from "react-hot-toast";
import { useOrg } from "@/hooks/use-org";
import {
  Badge, Button, Card, CardHeader, EmptyState, ErrorState, OutOfDate, Input, Modal, PageHeader, ProgressBar, Select, StatCard,
} from "@/components/ui";
import { mutate, toastResponseError } from "@/lib/client/mutate";
import { addDaysToKey, formatInZone } from "@/lib/datetime";
import { filterActiveMembers } from "@/lib/member-filters";
import { canManageStudyHours } from "@/lib/travel-access";
import { canVerifySession, currentWeekStart, type MemberWeekProgress, type SessionTotals } from "@/lib/study-hours";

interface StudyHourRow {
  id: string;
  member_id: string;
  session_date: string;
  location: string | null;
  hours: number;
  notes: string | null;
  verified_at: string | null;
  member_profiles: { full_name: string; user_id?: string | null } | null;
}

interface ProgressResponse {
  weekStart: string;
  weekEnd: string;
  chapterGoal: number;
  isOfficer: boolean;
  rows: MemberWeekProgress[];
  summary: { logged: number; verified: number; unverified: number; membersWithGoal: number; membersMet: number; membersBehind: number };
  overrides: Array<{ member_id: string; weekly_goal: number; reason: string | null }>;
}

export default function StudyHoursPage() {
  const { orgId, userId, role, orgTimeZone } = useOrg();
  const isOfficer = canManageStudyHours(role);
  const [rows, setRows] = useState<StudyHourRow[]>([]);
  const [totals, setTotals] = useState<SessionTotals>({ hours: 0, verified: 0, sessions: 0, leaders: [] });
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  /** Pages on screen, kept so verifying an old entry doesn't jump back to the top. */
  const pages = useRef(1);
  const [members, setMembers] = useState<Array<{ id: string; full_name: string; user_id?: string | null }>>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ memberId: "", sessionDate: "", location: "", hours: "2", notes: "" });
  const [week, setWeek] = useState<string | null>(null);
  const [progress, setProgress] = useState<ProgressResponse | null>(null);
  const [progressFailed, setProgressFailed] = useState(false);
  const [sessionsFailed, setSessionsFailed] = useState(false);
  const [goalInput, setGoalInput] = useState("");
  const [savingGoal, setSavingGoal] = useState(false);
  const [override, setOverride] = useState<{ memberId: string; name: string; goal: string; reason: string } | null>(null);

  const myMemberId = useMemo(() => members.find((m) => m.user_id && m.user_id === userId)?.id ?? null, [members, userId]);

  const loadSessions = useCallback(async (oid: string) => {
    const shown: StudyHourRow[] = [];
    for (let page = 1; page <= pages.current; page++) {
      const res = await fetch(`/api/study-hours?org_id=${encodeURIComponent(oid)}&page=${page}`).catch(() => null);
      if (!res?.ok) {
        setSessionsFailed(true);
        if (res) void toastResponseError(res, "Couldn't load study hours");
        return false;
      }
      const data = (await res.json()) as { rows: StudyHourRow[]; hasMore: boolean; totals: SessionTotals };
      shown.push(...data.rows.filter((r) => !shown.some((s) => s.id === r.id)));
      setTotals(data.totals);
      setHasMore(data.hasMore);
      if (!data.hasMore) break;
    }
    setRows(shown);
    setSessionsFailed(false);
    return true;
  }, []);

  const load = useCallback(async (oid: string) => {
    const [, mRes] = await Promise.all([
      loadSessions(oid),
      fetch(`/api/members?org_id=${encodeURIComponent(oid)}&scope=roster`),
    ]);
    if (mRes.ok) {
      const data = await mRes.json();
      setMembers(
        filterActiveMembers(data as Array<{ id: string; full_name: string; membership_status: string; user_id?: string | null }>)
          .map((m) => ({ id: m.id, full_name: m.full_name, user_id: m.user_id ?? null })),
      );
    }
  }, [loadSessions]);

  async function showMore() {
    if (!orgId) return;
    setLoadingMore(true);
    pages.current += 1;
    if (!(await loadSessions(orgId))) pages.current -= 1;
    setLoadingMore(false);
  }

  const loadProgress = useCallback(async (oid: string, weekKey: string | null) => {
    const q = weekKey ? `&week=${weekKey}` : "";
    setProgressFailed(false);
    const res = await fetch(`/api/study-hours/progress?org_id=${encodeURIComponent(oid)}${q}`).catch(() => null);
    if (!res?.ok) {
      setProgressFailed(true);
      if (res) void toastResponseError(res, "Couldn't load weekly progress");
      return;
    }
    const data = (await res.json()) as ProgressResponse;
    setProgress(data);
    setGoalInput(data.chapterGoal ? String(data.chapterGoal) : "");
  }, []);

  useEffect(() => {
    if (orgId) load(orgId);
  }, [orgId, load]);

  useEffect(() => {
    if (orgId) loadProgress(orgId, week);
  }, [orgId, week, loadProgress]);

  const refresh = () => {
    if (!orgId) return;
    void load(orgId);
    void loadProgress(orgId, week);
  };

  const leaderboard = totals.leaders;
  const leaderboardRanks = competitionRanks(leaderboard, (m) => `${m.verified}|${m.hours}`);

  const thisWeek = currentWeekStart(orgTimeZone);
  const shownWeek = progress?.weekStart ?? thisWeek;
  const isThisWeek = shownWeek === thisWeek;

  function openLog() {
    setForm({ memberId: isOfficer ? "" : myMemberId ?? "", sessionDate: "", location: "", hours: "2", notes: "" });
    setOpen(true);
  }

  async function logHours() {
    const memberId = isOfficer ? form.memberId : myMemberId;
    if (!orgId || !memberId || !form.sessionDate) return;
    const r = await mutate("/api/study-hours", {
      method: "POST",
      body: {
        orgId,
        memberId,
        sessionDate: form.sessionDate,
        location: form.location,
        hours: parseFloat(form.hours),
        notes: form.notes,
      },
    }, { success: "Study hours logged", failure: "Couldn't log study hours" });
    if (!r.ok) return;
    setOpen(false);
    refresh();
  }

  async function setVerified(id: string, verify: boolean) {
    if (!orgId) return;
    const r = await mutate("/api/study-hours", { method: "PATCH", body: { id, orgId, verify } }, {
      success: verify ? "Verified" : "Verification removed",
      failure: "Couldn't update the session",
    });
    if (r.ok) refresh();
  }

  async function saveGoal() {
    if (!orgId) return;
    const goal = goalInput.trim() === "" ? 0 : Number(goalInput);
    if (!Number.isFinite(goal) || goal < 0 || goal > 168) {
      toast.error("Enter a goal between 0 and 168 hours.");
      return;
    }
    setSavingGoal(true);
    const r = await mutate("/api/study-hours/settings", { method: "PATCH", body: { orgId, weeklyGoal: goal } }, {
      success: goal > 0 ? "Weekly goal saved" : "Weekly goal turned off",
    });
    setSavingGoal(false);
    if (r.ok) void loadProgress(orgId, week);
  }

  async function saveOverride() {
    if (!orgId || !override) return;
    const goal = Number(override.goal);
    if (!Number.isFinite(goal) || goal <= 0 || goal > 168) {
      toast.error("Enter a goal between 0.5 and 168 hours.");
      return;
    }
    const r = await mutate("/api/study-hours/overrides", {
      method: "POST",
      body: { orgId, memberId: override.memberId, weeklyGoal: goal, reason: override.reason },
    }, { success: "Personal goal saved" });
    if (r.ok) {
      setOverride(null);
      void loadProgress(orgId, week);
    }
  }

  async function clearOverride(memberId: string) {
    if (!orgId) return;
    const res = await fetch(`/api/study-hours/overrides?org_id=${encodeURIComponent(orgId)}&member_id=${encodeURIComponent(memberId)}`, { method: "DELETE" });
    if (!res.ok) {
      void toastResponseError(res, "Couldn't remove the personal goal");
      return;
    }
    toast.success("Personal goal removed");
    setOverride(null);
    void loadProgress(orgId, week);
  }

  const myRow = progress && !progress.isOfficer ? progress.rows[0] : null;

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Study Hours"
        description="Track and verify member study sessions"
        action={
          <Button size="sm" icon={<Plus size={14} />} onClick={openLog} disabled={!isOfficer && !myMemberId}>Log hours</Button>
        }
      />
      <OutOfDate what="This page" show={sessionsFailed || (progressFailed && progress !== null)} onRetry={refresh} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard title="Total logged" value={totals.hours.toFixed(1)} icon={<BookOpen size={16} />} />
        <StatCard title="Verified" value={totals.verified.toFixed(1)} icon={<CheckCircle2 size={16} />} />
        <StatCard title="Sessions" value={totals.sessions} />
        <StatCard
          title={isThisWeek ? "On track this week" : "On track that week"}
          value={progress && progress.summary.membersWithGoal > 0 ? `${progress.summary.membersMet}/${progress.summary.membersWithGoal}` : "—"}
          icon={<Target size={16} />}
        />
      </div>

      <Card padding="sm">
        <CardHeader
          title={isThisWeek ? "This week" : "Week"}
          description={progress ? `${formatInZone(progress.weekStart, "date", orgTimeZone)} – ${formatInZone(progress.weekEnd, "date", orgTimeZone)} · weeks start Monday` : undefined}
          icon={<Trophy size={16} />}
          action={
            <div className="flex gap-1">
              <Button size="sm" variant="secondary" className="min-w-11" aria-label="Previous week" icon={<ChevronLeft size={14} />}
                onClick={() => setWeek(addDaysToKey(shownWeek, -7))} />
              {!isThisWeek && <Button size="sm" variant="secondary" onClick={() => setWeek(null)}>This week</Button>}
              <Button size="sm" variant="secondary" className="min-w-11" aria-label="Next week" icon={<ChevronRight size={14} />}
                disabled={isThisWeek} onClick={() => setWeek(addDaysToKey(shownWeek, 7))} />
            </div>
          }
        />

        {isOfficer && (
          <div className="flex flex-wrap items-end gap-2 mb-4">
            <Input
              label="Chapter weekly goal (hours)"
              type="number"
              min={0}
              max={168}
              step="0.5"
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
              placeholder="No goal"
            />
            <Button size="sm" loading={savingGoal} onClick={saveGoal}>Save goal</Button>
            <p className="text-xs text-muted-foreground basis-full">
              Shows on members&apos; to-do lists. Members on academic probation can get their own goal below.
            </p>
          </div>
        )}

        {!progress && progressFailed ? (
          <ErrorState title="Your progress didn't load" onRetry={() => { void (orgId && loadProgress(orgId, week)); }} />
        ) : !progress ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : myRow ? (
          <div className="space-y-2">
            {myRow.goal > 0 ? (
              <>
                <p className="text-sm">
                  <strong>{myRow.logged}</strong> of {myRow.goal} hours logged
                  {myRow.overridden && <Badge label="Personal goal" color="purple" className="ml-2" />}
                </p>
                <ProgressBar ariaLabel="Your study hours this week" value={myRow.percent} color={myRow.metLogged ? "green" : undefined} />
              </>
            ) : (
              <p className="text-sm"><strong>{myRow.logged}</strong> hours logged. The chapter hasn&apos;t set a weekly goal.</p>
            )}
            <p className="text-xs text-muted-foreground">{myRow.verified} verified · {myRow.unverified} waiting for an officer</p>
          </div>
        ) : progress.rows.length === 0 ? (
          <EmptyState title="No active members" />
        ) : (
          <div className="ds-table-wrap">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th className="ds-table-num">Logged</th>
                  <th className="ds-table-num">Goal</th>
                  <th className="ds-table-num">Verified</th>
                  <th className="ds-table-num">Unverified</th>
                  <th>Status</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {progress.rows.map((r) => {
                  const ov = progress.overrides.find((o) => o.member_id === r.memberId);
                  return (
                    <tr key={r.memberId}>
                      <td>{r.name}</td>
                      <td className="ds-table-num">{r.logged}</td>
                      <td className="ds-table-num">
                        {r.goal > 0 ? r.goal : "—"}
                        {r.overridden && <Badge label="Personal" color="purple" className="ml-1" />}
                      </td>
                      <td className="ds-table-num">{r.verified}</td>
                      <td className="ds-table-num">{r.unverified}</td>
                      <td>
                        {r.goal === 0 ? (
                          <span className="text-xs text-muted-foreground">No goal</span>
                        ) : r.metVerified ? (
                          <Badge label="Met (verified)" color="green" />
                        ) : r.metLogged ? (
                          <Badge label="Met, needs verifying" color="yellow" />
                        ) : (
                          <Badge label={`${r.remaining}h short`} color="red" />
                        )}
                      </td>
                      <td>
                        <Button size="sm" variant="secondary"
                          onClick={() => setOverride({ memberId: r.memberId, name: r.name, goal: ov ? String(ov.weekly_goal) : "", reason: ov?.reason ?? "" })}>
                          {ov ? "Edit goal" : "Set goal"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {leaderboard.length > 0 && (
        <Card padding="sm">
          <CardHeader title="Leaderboard" description={`${leaderboard[0].name} leads with ${leaderboard[0].verified.toFixed(1)} verified hours`} icon={<Trophy size={16} />} />
          <div className="space-y-2">
            {leaderboard.map((m, i) => (
              <div key={m.memberId} className="flex items-center justify-between text-sm p-2 rounded-lg bg-surface-1">
                <span className="font-medium">#{leaderboardRanks[i]} {m.name}</span>
                <span className="text-muted-foreground">{m.verified.toFixed(1)}h verified · {m.sessions} sessions</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {rows.length === 0 ? (
        <EmptyState icon={<BookOpen size={24} />} title="No study hours yet" action={<Button size="sm" onClick={openLog}>Log first session</Button>} />
      ) : (
        <Card padding="none">
          <div className="divide-y divide-border">
            {rows.map((r) => {
              const mayVerify = isOfficer && canVerifySession({ isOfficer, viewerUserId: userId, sessionMemberUserId: r.member_profiles?.user_id ?? null });
              return (
                <div key={r.id} className="flex items-center justify-between gap-3 p-4">
                  <div>
                    <p className="font-medium text-sm">{r.member_profiles?.full_name ?? "Member"}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatInZone(r.session_date, "date", orgTimeZone)} · {r.hours}h{r.location ? ` · ${r.location}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.verified_at ? (
                      <>
                        <Badge label="Verified" color="green" />
                        {mayVerify && (
                          <Button size="sm" variant="secondary" onClick={() => setVerified(r.id, false)}>Undo</Button>
                        )}
                      </>
                    ) : mayVerify ? (
                      <Button size="sm" variant="secondary" onClick={() => setVerified(r.id, true)}>Verify</Button>
                    ) : (
                      <Badge label={isOfficer ? "Pending — another officer verifies" : "Pending"} color="yellow" />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {hasMore && (
            <div className="border-t border-border p-3">
              <Button variant="secondary" className="min-h-11 w-full" loading={loadingMore} onClick={showMore}>
                Show older sessions
              </Button>
            </div>
          )}
        </Card>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Log study hours"
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={logHours}>Save</Button></>}
      >
        <div className="space-y-3">
          {isOfficer ? (
            <Select label="Member" value={form.memberId} onChange={(e) => setForm({ ...form, memberId: e.target.value })}
              options={[{ value: "", label: "Select member…" }, ...members.map((m) => ({ value: m.id, label: m.full_name }))]} />
          ) : null}
          <Input label="Date" type="date" value={form.sessionDate} onChange={(e) => setForm({ ...form, sessionDate: e.target.value })} />
          <Input label="Location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Library, chapter house..." />
          <Input label="Hours" type="number" step="0.5" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} />
          <Input label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          <p className="text-xs text-muted-foreground flex items-center gap-1">
            <Clock size={12} /> {isOfficer ? "Hours you log for someone else count as verified. Your own hours need another officer." : "An officer verifies your hours."}
          </p>
        </div>
      </Modal>

      <Modal
        open={Boolean(override)}
        onClose={() => setOverride(null)}
        title={override ? `Personal goal: ${override.name}` : "Personal goal"}
        footer={
          <>
            {override && progress?.overrides.some((o) => o.member_id === override.memberId) && (
              <Button variant="secondary" onClick={() => clearOverride(override.memberId)}>Use chapter goal</Button>
            )}
            <Button variant="secondary" onClick={() => setOverride(null)}>Cancel</Button>
            <Button onClick={saveOverride}>Save</Button>
          </>
        }
      >
        {override && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Replaces the chapter goal for this member, for example while on academic probation. Only officers and the member can see it.
            </p>
            <Input label="Weekly goal (hours)" type="number" min={0.5} max={168} step="0.5" value={override.goal}
              onChange={(e) => setOverride({ ...override, goal: e.target.value })} />
            <Input label="Reason (optional)" value={override.reason} maxLength={200}
              onChange={(e) => setOverride({ ...override, reason: e.target.value })} placeholder="Academic probation" />
          </div>
        )}
      </Modal>
    </div>
  );
}
