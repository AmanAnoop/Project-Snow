import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/** The cleanup runs every 30 minutes (vercel.json). Two hours leaves room for a few slow or missed runs. */
const RECENT_MS = 2 * 60 * 60_000;

/**
 * Why Safe Rides can't be turned on right now, or null when it can. Rides hold
 * addresses and phone numbers, so the job that removes them has to be working
 * first: its latest finished run succeeded, a short while ago. Not knowing
 * counts as not working.
 */
export async function rideCleanupProblem(service: SupabaseClient, now = Date.now()): Promise<string | null> {
  const { data, error } = await service.from("scheduled_job_runs").select("outcome, finished_at")
    .eq("job", "ride-cleanup").not("finished_at", "is", null).order("finished_at", { ascending: false }).limit(1).maybeSingle();
  if (error) {
    console.error("[rides] could not read the cleanup runs", error.code);
    return "Safe Rides can't be turned on right now: we couldn't check that old addresses and phone numbers are being removed. Try again.";
  }
  if (!data) return "Safe Rides can't be turned on yet: the job that removes old addresses and phone numbers has never run.";
  if (data.outcome !== "completed") return "Safe Rides can't be turned on yet: the job that removes old addresses and phone numbers failed the last time it ran.";
  if (!(now - Date.parse(String(data.finished_at)) <= RECENT_MS)) return "Safe Rides can't be turned on yet: the job that removes old addresses and phone numbers hasn't run in the last two hours.";
  return null;
}
