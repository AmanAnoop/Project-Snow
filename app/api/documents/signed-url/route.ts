import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/api-org-role";
import { dbError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { documentPathOf, outsideLinkOf } from "@/lib/document-file";
import { createPrivateFileLink } from "@/lib/supabase/private-files";

const LINK_SECONDS = 10 * 60;

/** A link to a document's file, or to one of its older versions, that works for ten minutes. The database shows private documents only to the people who may read them. */
export const GET = orgRoute({ query: z.object({ org_id: uuid, document_id: uuid, version_id: uuid.optional() }) }, async ({ supabase, orgId, query }) => {
  const denied = await requirePermission(supabase, orgId, "view_documents");
  if (denied) return denied;
  const { data: doc, error } = await supabase.from("documents").select("title, storage_path, url")
    .eq("id", query.document_id).eq("org_id", orgId).maybeSingle();
  if (error) return dbError(error, { where: "documents.link" });
  if (!doc) return jsonError("We couldn't find that document.", 404);

  let row: { storage_path: string | null; url: string | null } = doc;
  if (query.version_id) {
    const { data: old, error: oldError } = await supabase.from("document_versions").select("storage_path, url")
      .eq("id", query.version_id).eq("document_id", query.document_id).maybeSingle();
    if (oldError) return dbError(oldError, { where: "documents.link.version" });
    if (!old) return jsonError("We couldn't find that version.", 404);
    row = old;
  }
  // A private link to a page somewhere else isn't in the list, so it is given here.
  const outside = outsideLinkOf(row);
  if (outside) return NextResponse.json({ url: outside, title: doc.title, expiresIn: LINK_SECONDS }, { headers: { "Cache-Control": "no-store" } });

  const link = await createPrivateFileLink(supabase, {
    bucket: "documents", stored: documentPathOf(row, orgId), owner: { orgId }, canView: true, expiresInSeconds: LINK_SECONDS,
  });
  if (!link.ok) return jsonError(link.error, link.status);
  return NextResponse.json({ url: link.url, title: doc.title, expiresIn: LINK_SECONDS }, { headers: { "Cache-Control": "no-store" } });
});
