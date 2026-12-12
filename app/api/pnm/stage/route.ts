import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { logActivity, type ActivityEntity } from "@/lib/activity";
import { PNM_STAGES, STAGE_LABEL, stageOf } from "@/lib/recruitment";

/**
 * Move a PNM to another pipeline stage. Officers who run recruitment only;
 * the move is written to the PNM's activity timeline (no private details).
 */
export const PATCH = orgRoute(
  {
    body: z.object({ orgId: uuid, pnmId: uuid, stage: z.enum(PNM_STAGES) }),
    permission: "manage_recruitment",
  },
  async ({ supabase, user, orgId, body }) => {
    const { data: lead } = await supabase
      .from("pnm_leads")
      .select("id, stage, status")
      .eq("id", body.pnmId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!lead) return jsonError("PNM not found", 404);

    const from = stageOf(lead);
    if (from === body.stage) return NextResponse.json({ id: lead.id, stage: from });

    const { data, error } = await supabase
      .from("pnm_leads")
      .update({ stage: body.stage })
      .eq("id", body.pnmId)
      .eq("org_id", orgId)
      .select("id, stage, status, stage_changed_at")
      .single();
    if (error) {
      if (error.code === "42703") return jsonError("Recruitment stages need the latest database update (migration 086).", 503);
      return jsonError(error.message, 500);
    }

    await logActivity(supabase, {
      orgId,
      actorId: user.id,
      // "pnm" is added to ActivityEntity in lib/activity.ts by the lead.
      entityType: "pnm" as ActivityEntity,
      entityId: body.pnmId,
      action: "stage_changed",
      summary: `moved from ${STAGE_LABEL[from]} to ${STAGE_LABEL[body.stage]}`,
      metadata: { from, to: body.stage },
    });

    return NextResponse.json(data);
  },
);
