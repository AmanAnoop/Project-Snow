import { privateFilePath, privatePathOf } from "@/lib/supabase/private-files";

interface StoredDocument { storage_path?: string | null; url?: string | null }

/** The address of a document that is a link to a page somewhere else, not a file in our storage. Null for a stored file. */
export function outsideLinkOf(row: StoredDocument): string | null {
  const url = String(row.url ?? "");
  return /^https:\/\/\S+$/.test(url) && privateFilePath("documents", url) === null && (!row.storage_path || row.storage_path === url) ? url : null;
}

/** Where a document's file is kept. Older rows hold a full address, some of them only in `url`. Null when it isn't this chapter's. */
export function documentPathOf(row: StoredDocument, orgId: string): string | null {
  return privatePathOf("documents", row.storage_path, { orgId }) ?? privatePathOf("documents", row.url, { orgId });
}
