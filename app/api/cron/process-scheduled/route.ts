import { cronJob } from "@/lib/cron-auth";
import { processDueScheduledMessages } from "@/lib/scheduled-comms";

export const GET = cronJob("process-scheduled", async (supabase) => {

  const result = await processDueScheduledMessages(supabase, { respectQuietHours: true });
  const now = new Date().toISOString();

  // Housekeeping: end support ("view as chapter") sessions that have expired.
  const { data: endedSessions, error } = await supabase.rpc("end_impersonation_sessions");

  // A queued message waiting for setup is visible to the chapter and can
  // resume later. The communications helper includes it in its status text.
  const failed = result.errors.some((message) =>
    !/^Message [^:]+: (?:Texting|Email) is not set up yet, so the (?:text|email) is waiting\./.test(message));
  if (error || failed) throw new Error("Scheduled work failed");
  return { processed: result.processed, skipped: result.skipped, endedSupportSessions: endedSessions ?? 0, at: now };
});
