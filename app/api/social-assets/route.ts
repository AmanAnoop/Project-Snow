import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/api-org-role";
import { dbError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { removeFilesNow } from "@/lib/removed-files";
import { privatePathOf } from "@/lib/supabase/private-files";

interface Asset { id: string; org_id: string; file_url: string | null }

/** The stored file is never sent. `file_url` opens it through our own check, or is null when there is none. */
function forScreen<T extends Asset>(asset: T): T {
  const opens = privatePathOf("documents", asset.file_url, { orgId: asset.org_id }) !== null;
  return { ...asset, file_url: opens ? `/api/social-assets/file?org_id=${asset.org_id}&id=${asset.id}` : null };
}

export const GET = orgRoute({ query: z.object({ org_id: uuid }) }, async ({ supabase, orgId }) => {
  const { data, error } = await supabase.from("social_assets").select("*").eq("org_id", orgId).order("created_at", { ascending: false });
  if (error) return dbError(error, { where: "social-assets.GET", fallback: "Couldn't load the library. Try again." });
  return NextResponse.json(((data ?? []) as Asset[]).map(forScreen));
});

export const POST = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      title: z.string().trim().min(1).max(200),
      assetType: z.string().max(40).default("template"),
      content: z.string().max(20_000).nullish(),
      /** The path the upload answered with. An older page sends the full address; the path is kept. */
      fileUrl: z.string().max(2000).nullish(),
    }),
  },
  async ({ supabase, user, orgId, body }) => {
    const denied = await requirePermission(supabase, orgId, "manage_social");
    if (denied) return denied;
    const path = body.fileUrl ? privatePathOf("documents", body.fileUrl, { orgId }) : null;
    if (body.fileUrl && !path) return jsonError("That file could not be used. Upload it again.", 400);

    const { data, error } = await supabase.from("social_assets").insert({
      org_id: orgId, title: body.title, asset_type: body.assetType, content: body.content ?? null, file_url: path, created_by: user.id,
    }).select().single();
    if (error) return dbError(error, { where: "social-assets.POST", fallback: "The file wasn't saved to the library. Try again." });
    return NextResponse.json(forScreen(data as Asset), { status: 201 });
  },
);

export const DELETE = orgRoute({ query: z.object({ org_id: uuid, id: uuid }) }, async ({ supabase, orgId, query }) => {
  const denied = await requirePermission(supabase, orgId, "manage_social");
  if (denied) return denied;
  const { data, error } = await supabase.from("social_assets").delete().eq("id", query.id).eq("org_id", orgId).select("id");
  if (error) return dbError(error, { where: "social-assets.DELETE", fallback: "The file wasn't removed. Try again." });
  if (!data?.length) return jsonError("We couldn't find that file.", 404);
  await removeFilesNow();
  return NextResponse.json({ success: true });
});
