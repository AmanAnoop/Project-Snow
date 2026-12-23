import { privateFilePath } from "@/lib/supabase/private-files";

/** The place of a receipt file in this chapter's folder, or null for anything else (an outside link, another chapter). */
export function receiptPathInOrg(orgId: string, stored: unknown): string | null {
  const path = typeof stored === "string" ? privateFilePath("receipts", stored) : null;
  return path?.startsWith(`${orgId}/`) ? path : null;
}
