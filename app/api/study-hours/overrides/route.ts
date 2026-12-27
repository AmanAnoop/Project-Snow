import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { dbError } from "@/lib/api/errors";

/**
 * Per-member weekly goal (academic probation). Officers write; RLS lets only
 * officers and the member read (migration 088).
 */
export const GET = orgRoute({ query: z.object({ org_id: uuid }) }, async ({ supabase, orgId }) => {
  const { data, error } = await supabase
    .from("study_hours_goal_overrides")
    .select("member_id, weekly_goal, reason, updated_at")
    .eq("org_id", orgId);
  if (error) return NextResponse.json([]);
  return NextResponse.json(data ?? []);
});

export const POST = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      memberId: uuid,
      weeklyGoal: z.number().gt(0).max(168),
      reason: z.string().max(200).optional(),
    }),
    permission: "manage_study_hours",
  },
  async ({ supabase, orgId, body }) => {
    const { data: member } = await supabase.from("member_profiles").select("id").eq("id", body.memberId).eq("org_id", orgId).maybeSingle();
    if (!member) return jsonError("Member not found", 404);
    const { data, error } = await supabase
      .from("study_hours_goal_overrides")
      .upsert(
        { org_id: orgId, member_id: body.memberId, weekly_goal: Math.round(body.weeklyGoal * 10) / 10, reason: body.reason?.trim() || null },
        { onConflict: "org_id,member_id" },
      )
      .select("member_id, weekly_goal, reason")
      .single();
    if (error) return dbError(error, { where: "study-hours.overrides", fallback: "Couldn't save that goal. Try again." });
    return NextResponse.json(data);
  },
);

export const DELETE = orgRoute(
  { query: z.object({ org_id: uuid, member_id: uuid }), permission: "manage_study_hours" },
  async ({ supabase, orgId, query }) => {
    const { error } = await supabase
      .from("study_hours_goal_overrides")
      .delete()
      .eq("org_id", orgId)
      .eq("member_id", query.member_id);
    if (error) return dbError(error, { where: "study-hours.overrides", fallback: "Couldn't save that goal. Try again." });
    return NextResponse.json({ ok: true });
  },
);
