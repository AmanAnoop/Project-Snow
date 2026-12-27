import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { logError } from "@/lib/api/errors";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Removes stored files whose record is gone. The database queues them when a
 * photo, document, brand file or task file is removed (migration 327), and
 * keeps a file that another record still uses. One that can't be removed stays
 * on the list and is tried again later.
 */
export async function removeQueuedFiles(service: SupabaseClient, limit: number): Promise<{ removed: number; failed: number }> {
  const { data, error } = await service.rpc("claim_removed_files", { p_limit: limit });
  if (error) throw error;
  let removed = 0;
  let failed = 0;
  for (const file of (data ?? []) as Array<{ id: number; bucket: string; path: string }>) {
    // A file that is already gone is not an error here.
    const { error: storageError } = await service.storage.from(file.bucket).remove([file.path]);
    if (storageError) {
      failed += 1;
      logError("files.remove", { message: storageError.message });
    } else removed += 1;
    const { error: saveError } = await service.rpc("finish_removed_file", { p_id: file.id, p_error: storageError?.message ?? null });
    if (saveError) throw saveError;
  }
  return { removed, failed };
}

/** After someone removes something. The record is already gone, so a problem here never fails their request: the job tries again. */
export async function removeFilesNow(): Promise<void> {
  try {
    await removeQueuedFiles(await createServiceClient(), 20);
  } catch (err) {
    logError("files.remove-now", err);
  }
}
