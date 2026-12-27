import { cronJob } from "@/lib/cron-auth";

/** Takes addresses, phones and old ride logs away on time. The database knows the days. Only counts come back. */
export const GET = cronJob("ride-cleanup", async (supabase) => {
  const { data, error } = await supabase.rpc("ride_clean_up");
  if (error) throw error;
  return (data ?? {}) as Record<string, number>;
});
