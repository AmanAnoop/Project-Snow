import { NextResponse } from "next/server";
import { dbError, logError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: documentId } = await params;
  const { orgId, storagePath, fileSizeBytes, mimeType } = await request.json();
  if (!orgId || !storagePath) {
    return NextResponse.json({ error: "orgId and storagePath required" }, { status: 400 });
  }

  const denied = await requirePermission(supabase, orgId, "manage_documents");
  if (denied) return denied;

  const { data: doc, error: docErr } = await supabase
    .from("documents")
    .select("*")
    .eq("id", documentId)
    .eq("org_id", orgId)
    .maybeSingle();

  if (docErr || !doc) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 });
  }

  const currentVersion = Number((doc as { version?: number }).version ?? 1);
  const nextVersion = currentVersion + 1;

  const { data: urlData } = supabase.storage.from("documents").getPublicUrl(storagePath);

  const { data: updated, error: updateError } = await supabase
    .from("documents")
    .update({
      storage_path: storagePath,
      url: urlData.publicUrl,
      version: nextVersion,
      file_size_bytes: fileSizeBytes ?? null,
      mime_type: mimeType ?? null,
      uploaded_by: user.id,
    })
    .eq("id", documentId)
    .eq("org_id", orgId)
    .select()
    .single();

  if (updateError) {
    return dbError(updateError, { where: "documents.[id].version.POST" });
  }

  // Only once the new file is in place, so a refused change leaves no history row.
  const { error: historyError } = await supabase.from("document_versions").insert({
    document_id: documentId,
    version: currentVersion,
    storage_path: doc.storage_path,
    url: doc.url,
    uploaded_by: user.id,
  });
  if (historyError) logError("documents.[id].version.history", historyError);

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "document_version_uploaded",
    resource_type: "documents",
    resource_id: documentId,
    metadata: { version: nextVersion },
  });

  return NextResponse.json(updated);
}
