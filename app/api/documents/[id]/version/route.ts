import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/api-org-role";
import { dbError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { privatePathOf } from "@/lib/supabase/private-files";

/**
 * Replaces a document's file. The old version goes into its history and the
 * document moves forward in one step (save_document_version, migration 291),
 * or neither happens. `expectedVersion` is the version the person was looking
 * at: when someone else saved a newer one meanwhile, the answer is 409.
 */
export const POST = orgRoute(
  {
    params: z.object({ id: uuid }),
    body: z.object({
      orgId: uuid,
      storagePath: z.string().trim().min(1).max(1000),
      expectedVersion: z.number().int().min(1),
      fileSizeBytes: z.number().int().min(0).max(2_147_483_647).nullish(),
      mimeType: z.string().max(200).nullish(),
    }),
  },
  async ({ supabase, user, orgId, params, body }) => {
    const denied = await requirePermission(supabase, orgId, "manage_documents");
    if (denied) return denied;

    const { data: doc, error: docError } = await supabase
      .from("documents").select("id").eq("id", params.id).eq("org_id", orgId).maybeSingle();
    if (docError) return dbError(docError, { where: "documents.version.find" });
    if (!doc) return jsonError("We couldn't find that document.", 404);

    const path = privatePathOf("documents", body.storagePath, { orgId });
    if (!path) return jsonError("That file could not be used. Upload it again.", 400);
    const { data: saved, error } = await supabase.rpc("save_document_version", {
      p_document_id: params.id,
      p_expected_version: body.expectedVersion,
      p_storage_path: path,
      p_url: `storage:documents/${path}`,
      p_file_size_bytes: body.fileSizeBytes ?? null,
      p_mime_type: body.mimeType ?? null,
    });
    if (error?.code === "PT409") {
      return jsonError("Someone else saved a newer version. Reload to see it, then try again.", 409);
    }
    if (error) return dbError(error, { where: "documents.version.save", fallback: "The new version wasn't saved. The document is as it was. Try again." });

    await supabase.from("audit_logs").insert({
      org_id: orgId,
      actor_id: user.id,
      action: "document_version_uploaded",
      resource_type: "documents",
      resource_id: params.id,
      metadata: { version: (saved as { version?: number } | null)?.version },
    });
    return NextResponse.json(saved);
  },
);
