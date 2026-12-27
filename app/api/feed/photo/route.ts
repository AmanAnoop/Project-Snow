import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";

/** Posts a photo to the chapter feed, already approved. */
export const POST = orgRoute({
  body: z.object({ orgId: uuid, storagePath: z.string().trim().min(1).max(500), url: z.string().max(2000).nullish(), caption: z.string().max(2000).nullish() }),
  permission: "post_to_feed",
}, async ({ supabase, user, orgId, body: { url, storagePath, caption } }) => {
  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).single();

  const { data, error } = await supabase
    .from("photos")
    .insert({
      org_id: orgId,
      uploaded_by: user.id,
      uploader_name: profile?.full_name ?? "Member",
      url: url ?? storagePath,
      storage_path: storagePath,
      caption: caption ?? null,
      status: "approved",
      approved_by: user.id,
      approved_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (error) throw error;

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "feed_photo_posted",
    resource_type: "photos",
    resource_id: data.id,
  });

  return NextResponse.json(data, { status: 201 });
});
