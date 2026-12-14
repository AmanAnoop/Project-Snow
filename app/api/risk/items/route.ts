import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { logActivity } from "@/lib/activity";

/**
 * Check off a risk item and attach its proof. Officers only (RLS enforces
 * it too). Proof is a storage path in the documents bucket
 * ("storage:documents/<org>/risk/…"), a note, or the people named.
 */
export const PATCH = orgRoute(
  {
    permission: "manage_incidents",
    body: z.object({
      orgId: uuid,
      id: uuid,
      done: z.boolean().optional(),
      proofUrl: z.string().max(500).nullable().optional(),
      proofNote: z.string().max(2000).nullable().optional(),
      people: z.array(uuid).max(100).optional(),
    }),
  },
  async ({ supabase, user, orgId, body }) => {
    if (body.proofUrl && !body.proofUrl.startsWith(`storage:documents/${orgId}/`)) {
      return jsonError("Proof must be uploaded to this chapter's documents.", 400);
    }
    const updates: Record<string, unknown> = {};
    if (body.done !== undefined) {
      updates.done = body.done;
      updates.completed_by = body.done ? user.id : null;
      updates.completed_at = body.done ? new Date().toISOString() : null;
    }
    if (body.proofUrl !== undefined) updates.proof_url = body.proofUrl;
    if (body.proofNote !== undefined) updates.proof_note = body.proofNote?.trim() || null;
    if (body.people !== undefined) updates.people = body.people;
    if (Object.keys(updates).length === 0) return jsonError("Nothing to update", 400);

    const { data, error } = await supabase
      .from("risk_checklist_items")
      .update(updates)
      .eq("id", body.id)
      .eq("org_id", orgId)
      .select("id, checklist_id, label, done, proof_url, proof_note, people")
      .maybeSingle();
    if (error) return jsonError(error.message, 500);
    if (!data) return jsonError("Item not found", 404);

    if (body.done !== undefined) {
      await logActivity(supabase, {
        orgId,
        actorId: user.id,
        entityType: "risk_checklist",
        entityId: String(data.checklist_id),
        action: body.done ? "item_done" : "item_reopened",
        summary: `${body.done ? "checked off" : "reopened"} "${data.label}"`,
      });
    }
    return NextResponse.json(data);
  },
);
