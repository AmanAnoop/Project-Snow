import { cronJob } from "@/lib/cron-auth";

/** Gives drivers their points, then takes addresses, phones and old ride logs away on time. The database knows the days. Only counts come back. */
export const GET = cronJob("ride-cleanup", async (supabase) => {
  // Points must never hold up the privacy part, so it runs either way.
  const points = await supabase.rpc("ride_award_points");
  const { data, error } = await supabase.rpc("ride_clean_up");
  if (error) throw error;
  // Safe Rides turned off or an event moved: its checklist item is looked at again.
  const checked = await supabase.rpc("ride_check_checklists");
  if (points.error) throw points.error;
  if (checked.error) throw checked.error;
  return { ...((data ?? {}) as Record<string, number>), points: Number(points.data ?? 0) };
});
