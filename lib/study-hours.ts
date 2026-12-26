/**
 * Study hours: weekly progress per member.
 *
 * Weeks start on Monday. Sessions are stored as date-only keys
 * (`study_hours.session_date`, "2026-03-09"), so a session belongs to the
 * week of that calendar day — never shifted by a zone. "This week" is decided
 * by today's date in the chapter's time zone.
 *
 * The goal is the chapter's `organizations.settings.study_hours_weekly_goal`,
 * or a member's own override (academic probation) when one is set.
 *
 * Pure: no database, works in the browser, the server and tests.
 */

import { addDaysToKey, todayInZone, weekdayOfKey } from "@/lib/datetime";

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** First 10 chars of a date or timestamp string, if it looks like a date key. */
export function toDateKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const key = String(value).slice(0, 10);
  return DATE_KEY.test(key) ? key : null;
}

/** Monday (YYYY-MM-DD) of the week a date key falls in. */
export function weekStartKey(dayKey: string): string {
  const dow = (weekdayOfKey(dayKey) + 6) % 7; // Monday = 0 … Sunday = 6
  return addDaysToKey(dayKey, -dow);
}

/** Sunday (YYYY-MM-DD) that ends the week starting `weekStart`. */
export function weekEndKey(weekStart: string): string {
  return addDaysToKey(weekStartKey(weekStart), 6);
}

/** Monday of the current week in the chapter's zone. */
export function currentWeekStart(timeZone: string, now: Date = new Date()): string {
  return weekStartKey(todayInZone(timeZone, now));
}

/** Is a date key inside the Monday–Sunday week starting at `weekStart`? */
export function isInWeek(dayKey: string, weekStart: string): boolean {
  const start = weekStartKey(weekStart);
  return dayKey >= start && dayKey <= addDaysToKey(start, 6);
}

/** A usable weekly goal (> 0, at most 168 hours), or 0 for "no goal". */
export function normalizeGoal(value: unknown): number {
  const n = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(168, Math.round(n * 10) / 10);
}

export interface StudySession {
  member_id: string;
  session_date: string;
  hours: number | string;
  verified_at?: string | null;
}

export interface StudyMember {
  id: string;
  full_name: string;
}

export interface GoalOverride {
  member_id: string;
  weekly_goal: number | string;
}

export interface MemberWeekProgress {
  memberId: string;
  name: string;
  /** Goal that applies to this member (override or chapter goal; 0 = none). */
  goal: number;
  /** True when the goal comes from a per-member override. */
  overridden: boolean;
  logged: number;
  verified: number;
  unverified: number;
  sessions: number;
  /** Hours still to log to reach the goal (0 when met or no goal). */
  remaining: number;
  /** Logged hours meet the goal (false when there is no goal). */
  metLogged: boolean;
  /** Verified hours meet the goal (false when there is no goal). */
  metVerified: boolean;
  /** 0–100 share of the goal logged (0 when there is no goal). */
  percent: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Progress of every member for the week starting `weekStart` (any day of the
 * week works; it is snapped to Monday). Sessions outside the week, or for
 * members not listed, are ignored. Sorted by name.
 */
export function weeklyProgress(input: {
  weekStart: string;
  members: StudyMember[];
  sessions: StudySession[];
  chapterGoal: number | string | null | undefined;
  overrides?: GoalOverride[];
}): MemberWeekProgress[] {
  const start = weekStartKey(input.weekStart);
  const chapterGoal = normalizeGoal(input.chapterGoal);
  const overrides = new Map<string, number>();
  for (const o of input.overrides ?? []) {
    const g = normalizeGoal(o.weekly_goal);
    if (g > 0) overrides.set(String(o.member_id), g);
  }

  const totals = new Map<string, { logged: number; verified: number; sessions: number }>();
  for (const s of input.sessions) {
    const key = toDateKey(s.session_date);
    if (!key || !isInWeek(key, start)) continue;
    const hours = Number(s.hours);
    if (!Number.isFinite(hours) || hours <= 0) continue;
    const id = String(s.member_id);
    const t = totals.get(id) ?? { logged: 0, verified: 0, sessions: 0 };
    t.logged += hours;
    if (s.verified_at) t.verified += hours;
    t.sessions += 1;
    totals.set(id, t);
  }

  return input.members
    .map((m) => {
      const t = totals.get(m.id) ?? { logged: 0, verified: 0, sessions: 0 };
      const overridden = overrides.has(m.id);
      const goal = overridden ? overrides.get(m.id)! : chapterGoal;
      const logged = round1(t.logged);
      const verified = round1(t.verified);
      return {
        memberId: m.id,
        name: m.full_name,
        goal,
        overridden,
        logged,
        verified,
        unverified: round1(logged - verified),
        sessions: t.sessions,
        remaining: goal > 0 ? round1(Math.max(0, goal - logged)) : 0,
        metLogged: goal > 0 && logged >= goal,
        metVerified: goal > 0 && verified >= goal,
        percent: goal > 0 ? Math.min(100, Math.round((logged / goal) * 100)) : 0,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Chapter-level totals for a week's progress rows. */
export function summarizeWeek(rows: MemberWeekProgress[]) {
  const withGoal = rows.filter((r) => r.goal > 0);
  return {
    logged: round1(rows.reduce((s, r) => s + r.logged, 0)),
    verified: round1(rows.reduce((s, r) => s + r.verified, 0)),
    unverified: round1(rows.reduce((s, r) => s + r.unverified, 0)),
    membersWithGoal: withGoal.length,
    membersMet: withGoal.filter((r) => r.metLogged).length,
    membersBehind: withGoal.filter((r) => !r.metLogged).length,
  };
}

export interface SessionTotals {
  hours: number;
  verified: number;
  sessions: number;
  /** The eight members with the most verified hours, then most logged. */
  leaders: Array<{ memberId: string; name: string; hours: number; verified: number; sessions: number }>;
}

/** All-time totals. Pass every session, never one page of them. */
export function totalSessions(
  rows: Array<{ member_id: unknown; hours: unknown; verified_at?: unknown; member_profiles?: unknown }>,
): SessionTotals {
  const members = new Map<string, SessionTotals["leaders"][number]>();
  let hours = 0;
  let verified = 0;
  for (const r of rows) {
    const id = String(r.member_id);
    const profile = (Array.isArray(r.member_profiles) ? r.member_profiles[0] : r.member_profiles) as { full_name?: string } | null | undefined;
    const m = members.get(id) ?? { memberId: id, name: profile?.full_name ?? "Member", hours: 0, verified: 0, sessions: 0 };
    const h = Number(r.hours) || 0;
    hours += h;
    m.hours += h;
    m.sessions += 1;
    if (r.verified_at) {
      verified += h;
      m.verified += h;
    }
    members.set(id, m);
  }
  const leaders = [...members.values()]
    .map((m) => ({ ...m, hours: round1(m.hours), verified: round1(m.verified) }))
    .sort((a, b) => b.verified - a.verified || b.hours - a.hours || a.name.localeCompare(b.name))
    .slice(0, 8);
  return { hours: round1(hours), verified: round1(verified), sessions: rows.length, leaders };
}

/**
 * Can this user verify this session? Officers only, and never their own
 * session. (The database enforces the same rule; migration 088.)
 */
export function canVerifySession(input: {
  isOfficer: boolean;
  viewerUserId: string | null | undefined;
  sessionMemberUserId: string | null | undefined;
}): boolean {
  if (!input.isOfficer || !input.viewerUserId) return false;
  return input.sessionMemberUserId !== input.viewerUserId;
}
