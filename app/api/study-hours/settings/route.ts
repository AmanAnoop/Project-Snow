import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { canManageStudyHours } from "@/lib/travel-access";
import { createServiceClient } from "@/lib/supabase/server";
import { normalizeGoal } from "@/lib/study-hours";

/**
 * Officers set the chapter's weekly study-hours goal
 * (organizations.settings.study_hours_weekly_goal; 0 turns it off).
 * Only that one key is written, after the role check, with the service client
 * (organization updates are otherwise limited to admins).
 */
export const PATCH = orgRoute(
  { body: z.object({ orgId: uuid, weeklyGoal: z.number().min(0).max(168) }) },
  async ({ orgId, role, body }) => {
    if (!canManageStudyHours(role)) return jsonError("Officer access required", 403);
    const service = await createServiceClient();
    const { data: org } = await service.from("organizations").select("settings").eq("id", orgId).maybeSingle();
    if (!org) return jsonError("Organization not found", 404);
    const settings = { ...((org.settings ?? {}) as Record<string, unknown>) };
    const goal = normalizeGoal(body.weeklyGoal);
    if (goal > 0) settings.study_hours_weekly_goal = goal;
    else delete settings.study_hours_weekly_goal;
    const { error } = await service.from("organizations").update({ settings }).eq("id", orgId);
    if (error) return jsonError("Couldn't save the goal", 500);
    return NextResponse.json({ weeklyGoal: goal });
  },
);
