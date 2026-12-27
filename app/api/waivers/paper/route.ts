import { NextResponse } from "next/server";
import { z } from "zod";
import { dbError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { SPORTS_WAIVER_TYPES, type SportsWaiverTypeKey } from "@/lib/sports-waiver-types";
import { createPrivateFileLink, uploadPrivateFile } from "@/lib/supabase/private-files";
import { denyWaiverRecording } from "@/lib/waiver-access";

const MAX_BYTES = 10 * 1024 * 1024;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
const TYPES = SPORTS_WAIVER_TYPES.map((t) => t.key) as [SportsWaiverTypeKey, ...SportsWaiverTypeKey[]];

/**
 * An officer records a paper copy a player signed. The database marks it as a
 * paper copy with the officer's name (migration 330), so it never looks like
 * the player's own signature.
 */
export const POST = orgRoute(
  {
    form: z.object({ org_id: uuid, member_id: uuid, waiver_type: z.enum(TYPES), file: z.instanceof(Blob), expires_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
    resolveOrgId: async ({ form }) => form.org_id,
  },
  async ({ supabase, user, orgId, role, form }) => {
    const denied = await denyWaiverRecording(supabase, orgId, role);
    if (denied) return denied;
    const ext = EXT[form.file.type];
    if (!ext) return jsonError("Use a photo (JPEG, PNG or WebP) or a PDF.", 400);
    if (form.file.size === 0) return jsonError("That file is empty. Pick it again.", 400);
    if (form.file.size > MAX_BYTES) return jsonError("The file must be under 10 MB.", 400);

    // The database refuses this too. Asked here first, so no file is stored.
    const { data: own, error: ownError } = await supabase.from("member_profiles").select("id")
      .eq("id", form.member_id).eq("org_id", orgId).eq("user_id", user.id).maybeSingle();
    if (ownError) return dbError(ownError, { where: "waivers.paper.own", fallback: "The paper copy wasn't recorded. Try again." });
    if (own) return jsonError("You can't record a paper copy of your own waiver. Sign it yourself, or ask another officer to record it.", 400);

    const uploaded = await uploadPrivateFile(supabase, {
      bucket: "documents", path: `${orgId}/waivers/${crypto.randomUUID()}.${ext}`, file: await form.file.arrayBuffer(), owner: { orgId }, contentType: form.file.type,
    });
    if (!uploaded.ok) return jsonError(uploaded.error, uploaded.status);

    const { data, error } = await supabase.from("sports_waivers").upsert(
      { org_id: orgId, member_id: form.member_id, waiver_type: form.waiver_type, status: "completed", signed_at: new Date().toISOString(), document_url: uploaded.path, expires_at: form.expires_on ?? null },
      { onConflict: "org_id,member_id,waiver_type" },
    ).select("id, member_id, waiver_type, status, source, recorded_by_name, signed_at").single();
    if (error) {
      await supabase.storage.from("documents").remove([uploaded.path]);
      return dbError(error, { where: "waivers.paper", fallback: "The paper copy wasn't recorded. Try again." });
    }
    return NextResponse.json(data, { status: 201 });
  },
);

/** Opens a paper copy, for the people who can read the waiver. */
export const GET = orgRoute({ query: z.object({ org_id: uuid, id: uuid }) }, async ({ supabase, orgId, query }) => {
  const { data: waiver, error } = await supabase.from("sports_waivers").select("document_url, source")
    .eq("id", query.id).eq("org_id", orgId).maybeSingle();
  if (error) return dbError(error, { where: "waivers.paper.open" });
  if (waiver?.source !== "paper") return jsonError("We couldn't find that paper copy.", 404);
  const link = await createPrivateFileLink(supabase, { bucket: "documents", stored: waiver.document_url, owner: { orgId }, canView: true });
  if (!link.ok) return jsonError(link.error, link.status);
  return NextResponse.redirect(link.url, { headers: { "Cache-Control": "no-store" } });
});
