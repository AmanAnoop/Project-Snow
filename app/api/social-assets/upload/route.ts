import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { refusalFor, uploadType } from "@/lib/upload-rules";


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

  const { data: member } = await supabase
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .neq("status", "removed")
    .maybeSingle();

  if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const refusal = refusalFor(file, "brandFile");
  if (refusal) return NextResponse.json({ error: refusal }, { status: 400 });
  const mime = uploadType(file, "brandFile")!;

  const name = file instanceof File ? file.name : "asset.bin";
  const path = `${orgId}/${user.id}/${Date.now()}-${name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const buffer = Buffer.from(await file.arrayBuffer());

  const { data: stored, error } = await supabase.storage.from("documents").upload(path, buffer, {
    contentType: mime,
    upsert: false,
  });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const { data: urlData } = supabase.storage.from("documents").getPublicUrl(stored.path);

  return NextResponse.json({
    storagePath: stored.path,
    fileUrl: urlData.publicUrl,
    filename: name,
  }, { status: 201 });
}
