import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data, error } = await supabase
    .from("document_folders")
    .select("*")
    .eq("org_id", orgId)
    .order("name");

  if (error) return dbError(error, { where: "document-folders.GET" });
  return NextResponse.json(data ?? []);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, name, parentId } = await request.json();
  if (!orgId || !name?.trim()) {
    return NextResponse.json({ error: "orgId and name required" }, { status: 400 });
  }

  const denied = await requirePermission(supabase, String(orgId), "manage_documents");
  if (denied) return denied;

  const { data, error } = await supabase
    .from("document_folders")
    .insert({
      org_id: orgId,
      name: name.trim(),
      parent_id: parentId ?? null,
    })
    .select()
    .single();

  if (error) return dbError(error, { where: "document-folders.POST" });
  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, orgId, name, parentId } = await request.json();
  if (!id || !orgId) return NextResponse.json({ error: "id and orgId required" }, { status: 400 });

  const denied = await requirePermission(supabase, String(orgId), "manage_documents");
  if (denied) return denied;

  const updates: Record<string, unknown> = {};
  if (name !== undefined) updates.name = String(name).trim();
  if (parentId !== undefined) updates.parent_id = parentId;

  const { data, error } = await supabase
    .from("document_folders")
    .update(updates)
    .eq("id", id)
    .eq("org_id", orgId)
    .select()
    .single();

  if (error) return dbError(error, { where: "document-folders.PATCH" });
  return NextResponse.json(data);
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  const orgId = params.get("org_id");
  if (!id || !orgId) return NextResponse.json({ error: "id and org_id required" }, { status: 400 });

  const denied = await requirePermission(supabase, orgId, "manage_documents");
  if (denied) return denied;

  // Its documents stay, without a folder (the foreign key clears it).
  const { data: deleted, error } = await supabase
    .from("document_folders").delete().eq("id", id).eq("org_id", orgId).select("id");
  if (error) return dbError(error, { where: "document-folders.DELETE" });
  if (!deleted?.length) return NextResponse.json({ error: "We couldn't delete that folder." }, { status: 404 });
  return NextResponse.json({ success: true });
}
