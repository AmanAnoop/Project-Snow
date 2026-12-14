import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { logActivity } from "@/lib/activity";

const ROLE = z.enum(["risk_manager", "president", "advisor"]);
const LABEL: Record<z.infer<typeof ROLE>, string> = {
  risk_manager: "Risk Chair",
  president: "President",
  advisor: "Advisor",
};

/**
 * Sign off on a risk checklist. The database decides: the policy checks the
 * caller holds the role, a trigger refuses while any required item lacks
 * proof, and the last needed approval marks the checklist and event approved.
 */
export const POST = orgRoute(
  { body: z.object({ orgId: uuid, checklistId: uuid, approvalRole: ROLE }) },
  async ({ supabase, user, orgId, body }) => {
    const { error } = await supabase.from("risk_approvals").insert({
      org_id: orgId,
      checklist_id: body.checklistId,
      approval_role: body.approvalRole,
      approved_by: user.id,
    });
    if (error) {
      if (error.code === "P0001") return jsonError(error.message, 422, { code: "risk_incomplete" });
      if (error.code === "23505") return jsonError(`${LABEL[body.approvalRole]} approval is already recorded.`, 409);
      if (error.code === "42501") return jsonError(`Only the ${LABEL[body.approvalRole]} can give this approval.`, 403);
      return jsonError(error.message, 500);
    }
    const { data: checklist } = await supabase
      .from("risk_checklists")
      .select("approved, event_id")
      .eq("id", body.checklistId)
      .maybeSingle();
    await logActivity(supabase, {
      orgId,
      actorId: user.id,
      entityType: "risk_checklist",
      entityId: body.checklistId,
      action: "approved",
      summary: `gave ${LABEL[body.approvalRole]} approval${checklist?.approved ? " — the event is approved" : ""}`,
    });
    if (checklist?.event_id) {
      await logActivity(supabase, {
        orgId,
        actorId: user.id,
        entityType: "event",
        entityId: String(checklist.event_id),
        action: "risk_approval",
        summary: `gave ${LABEL[body.approvalRole]} risk approval${checklist.approved ? " — the event is approved" : ""}`,
      });
    }
    return NextResponse.json({ approved: Boolean(checklist?.approved) });
  },
);

/** Withdraw your own approval; the checklist reopens. */
export const DELETE = orgRoute(
  { body: z.object({ orgId: uuid, checklistId: uuid, approvalRole: ROLE }) },
  async ({ supabase, user, orgId, body }) => {
    const { data, error } = await supabase
      .from("risk_approvals")
      .delete()
      .eq("checklist_id", body.checklistId)
      .eq("approval_role", body.approvalRole)
      .eq("approved_by", user.id)
      .select("id");
    if (error) return jsonError(error.message, 500);
    if (!data?.length) return jsonError("You haven't given this approval.", 404);
    await logActivity(supabase, {
      orgId,
      actorId: user.id,
      entityType: "risk_checklist",
      entityId: body.checklistId,
      action: "approval_withdrawn",
      summary: `withdrew ${LABEL[body.approvalRole]} approval`,
    });
    return NextResponse.json({ ok: true });
  },
);
