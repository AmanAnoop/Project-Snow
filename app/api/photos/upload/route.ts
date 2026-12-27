import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { getMemberRole } from "@/lib/api-org-role";
import { withoutPhotoDetails } from "@/lib/photo-details";
import { refusalFor, uploadType } from "@/lib/upload-rules";
import { canUploadPhotos, getOrgPhotoPermissions, PHOTO_RULES_UNKNOWN } from "@/lib/photo-permissions";

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const formData = await request.formData();
  const file = formData.get("file");
  const orgId = String(formData.get("org_id") ?? "");

  if (!file || !(file instanceof Blob)) {
    return NextResponse.json({ error: "file required" }, { status: 400 });
  }
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data: member } = await supabase
    .from("org_members")
    .select("id")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .neq("status", "removed")
    .maybeSingle();

  if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const role = await getMemberRole(supabase, user.id, orgId);
  const perms = await getOrgPhotoPermissions(supabase, orgId);
  if (!perms) return NextResponse.json({ error: PHOTO_RULES_UNKNOWN }, { status: 503 });
  const mayUpload = role ? await canUploadPhotos(supabase, String(orgId), perms) : false;
  if (mayUpload === null) return NextResponse.json({ error: "Couldn't check your access. Try again." }, { status: 503 });
  if (!mayUpload) {
    return NextResponse.json({ error: "Your chapter restricts photo uploads to officers or the PR team" }, { status: 403 });
  }

  const refusal = refusalFor(file, "photo");
  if (refusal) return NextResponse.json({ error: refusal }, { status: 400 });
  const mime = uploadType(file, "photo")!;

  const name = file instanceof File ? file.name : "upload.jpg";
  const path = `${orgId}/${user.id}/${Date.now()}-${name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  // Where it was taken stays out of the stored file, whichever app or browser sent it.
  const clean = withoutPhotoDetails(new Uint8Array(await file.arrayBuffer()));
  if (!clean) return NextResponse.json({ error: "This photo is damaged. Open it on your device, save a copy and try that one." }, { status: 400 });
  const buffer = Buffer.from(clean);

  const { data: stored, error } = await supabase.storage.from("photos").upload(path, buffer, {
    contentType: mime,
    upsert: false,
  });

  if (error) return dbError(error, { where: "photos.upload", fallback: "The photo wasn't uploaded. Try again." });

  return NextResponse.json({ storagePath: stored.path, bucket: "photos" }, { status: 201 });
}
