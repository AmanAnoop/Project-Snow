import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAnyPermission } from "@/lib/api-org-role";
import { dbError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { logActivity } from "@/lib/activity";
import { FORM_MANAGERS } from "@/lib/form-signers";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * After a form changed: ask everyone who signed an earlier version to sign the
 * new one. What they signed before is kept, with the words it had then.
 */
export const POST = orgRoute(
  { params: z.object({ formId: uuid }), body: z.object({ orgId: uuid }) },
  async ({ supabase, user, orgId, params }) => {
    const denied = await requireAnyPermission(supabase, orgId, FORM_MANAGERS);
    if (denied) return denied;
    const { data: form, error } = await supabase.from("forms").select("id, title").eq("id", params.formId).eq("org_id", orgId).maybeSingle();
    if (error) return dbError(error, { where: "forms.new-signatures.form" });
    if (!form) return jsonError("We couldn't find that form.", 404);

    const service = await createServiceClient();
    const { data: asked, error: askError } = await service.rpc("request_new_signatures", { p_form_id: form.id });
    if (askError) return dbError(askError, { where: "forms.new-signatures", fallback: "Nobody was asked to sign again. Try again." });
    await logActivity(supabase, {
      orgId, actorId: user.id, entityType: "form", entityId: String(form.id), action: "new_signatures_requested",
      summary: `asked ${asked} ${asked === 1 ? "person" : "people"} to sign the new version of "${form.title}"`,
    });
    return NextResponse.json({ asked: Number(asked) });
  },
);
