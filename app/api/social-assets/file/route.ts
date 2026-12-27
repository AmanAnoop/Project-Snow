import { NextResponse } from "next/server";
import { z } from "zod";
import { dbError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { createPrivateFileLink } from "@/lib/supabase/private-files";

/** Opens a brand file: a link that works for ten minutes, for members of its chapter. */
export const GET = orgRoute({ query: z.object({ org_id: uuid, id: uuid }) }, async ({ supabase, orgId, query }) => {
  const { data: asset, error } = await supabase.from("social_assets").select("file_url")
    .eq("id", query.id).eq("org_id", orgId).maybeSingle();
  if (error) return dbError(error, { where: "social-assets.file" });
  if (!asset?.file_url) return jsonError("We couldn't find that file.", 404);
  const link = await createPrivateFileLink(supabase, { bucket: "documents", stored: asset.file_url, owner: { orgId }, canView: true });
  if (!link.ok) return jsonError(link.error, link.status);
  return NextResponse.redirect(link.url, { headers: { "Cache-Control": "no-store" } });
});
