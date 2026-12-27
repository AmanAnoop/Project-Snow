import { cronJob } from "@/lib/cron-auth";
import { removeQueuedFiles } from "@/lib/removed-files";

const BATCH = 50;
/** Enough for a removed chapter over a few nights, and short enough to finish in one run. */
const MOST_BATCHES = 20;

/** Removes stored files whose photo, document or brand file is gone, and that weren't removed at the time. */
export const GET = cronJob("clean-up-files", async (supabase) => {
  let removed = 0;
  let failed = 0;
  for (let batch = 0; batch < MOST_BATCHES; batch += 1) {
    const done = await removeQueuedFiles(supabase, BATCH);
    removed += done.removed;
    failed += done.failed;
    if (done.removed + done.failed === 0) break;
  }
  // The job shows as failed, so someone looks at files that can't be removed.
  if (failed) throw new Error(`${failed} stored files could not be removed. They are tried again later.`);
  return { removed, at: new Date().toISOString() };
});
