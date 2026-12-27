import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-org-role";
import { uploadPrivateFile } from "@/lib/supabase/private-files";
import { createClient } from "@/lib/supabase/server";

const MAX_BYTES = 15 * 1024 * 1024;
const ALLOWED = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "application/pdf",
]);

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const formData = await request.formData();
  const file = formData.get("file");
  const orgId = String(formData.get("org_id") ?? "");

  if (!file || !(file instanceof Blob)) {
    return NextResponse.json({ error: "file required" }, { status: 400 });
  }
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const denied = await requirePermission(supabase, orgId, "manage_social");
  if (denied) return denied;

  const mime = file.type || "application/octet-stream";
  if (!ALLOWED.has(mime)) {
    return NextResponse.json({ error: "Unsupported file type — use JPG, PNG, GIF, WebP, or PDF" }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "File must be under 15 MB" }, { status: 400 });
  }

  const name = file instanceof File ? file.name : "asset.bin";
  const path = `${orgId}/${user.id}/${Date.now()}-${name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const buffer = await file.arrayBuffer();

  const stored = await uploadPrivateFile(supabase, { bucket: "documents", path, file: buffer, owner: { orgId }, contentType: mime });
  if (!stored.ok) return NextResponse.json({ error: stored.error }, { status: stored.status });

  // The path, never a link. /api/social-assets/file opens it.
  return NextResponse.json({
    fileUrl: stored.path,
    filename: name,
  }, { status: 201 });
}
