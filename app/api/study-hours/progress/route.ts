import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { requirePermission } from "@/lib/api-org-role";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { fetchAllRows } from "@/lib/supabase/paging";
import { currentWeekStart, summarizeWeek, weekEndKey, weekStartKey, weeklyProgress } from "@/lib/study-hours";

/**
 * Weekly progress (logged vs goal, verified vs unverified). Officers get every
 * member; anyone else gets only their own row (overrides are private).
 */
export const GET = orgRoute(
  { query: z.object({ org_id: uuid, week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }) },
  async ({ supabase, user, orgId, query }) => {
    const denied = await requirePermission(supabase, orgId, "manage_study_hours");
    // Couldn't check: say so, rather than show an officer only their own row.
    if (denied && denied.status !== 403) return denied;
    const officer = !denied;
    const timeZone = await loadOrgTimeZone(supabase, orgId);
    const weekStart = query.week ? weekStartKey(query.week) : currentWeekStart(timeZone);
    const weekEnd = weekEndKey(weekStart);

    let membersQuery = supabase
      .from("member_profiles")
      .select("id, full_name, user_id")
      .eq("org_id", orgId)
      .in("membership_status", ["active", "new_member"]);
    if (!officer) membersQuery = membersQuery.eq("user_id", user.id);

    const [org, members, sessions, overrides] = await Promise.all([
      supabase.from("organizations").select("settings").eq("id", orgId).maybeSingle(),
      membersQuery,
      // Every session of the week: a large chapter passes the 1,000 rows one query returns.
      fetchAllRows(() => supabase.from("study_hours").select("id, member_id, session_date, hours, verified_at")
        .eq("org_id", orgId).gte("session_date", weekStart).lte("session_date", weekEnd)),
      // RLS: officers see all overrides, members only their own. Missing table (before 088) → none.
      supabase.from("study_hours_goal_overrides").select("member_id, weekly_goal, reason").eq("org_id", orgId),
    ]);
    if (sessions.error) throw sessions.error;

    const chapterGoal = (org.data?.settings as Record<string, unknown> | null)?.study_hours_weekly_goal ?? null;
    const rows = weeklyProgress({
      weekStart,
      members: (members.data ?? []).map((m) => ({ id: String(m.id), full_name: String(m.full_name ?? "Member") })),
      sessions: (sessions.data ?? []).map((s) => ({
        member_id: String(s.member_id), session_date: String(s.session_date), hours: Number(s.hours), verified_at: s.verified_at as string | null,
      })),
      chapterGoal: chapterGoal as number | string | null,
      overrides: (overrides.data ?? []).map((o) => ({ member_id: String(o.member_id), weekly_goal: Number(o.weekly_goal) })),
    });

    return NextResponse.json({
      weekStart,
      weekEnd,
      timeZone,
      chapterGoal: Number(chapterGoal ?? 0) || 0,
      isOfficer: officer,
      rows,
      summary: summarizeWeek(rows),
      overrides: officer ? overrides.data ?? [] : [],
    });
  },
);
