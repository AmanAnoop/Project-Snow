import { cronJob } from "@/lib/cron-auth";

const WAIT_MS = 15_000;

/** A step after the cleanup. Too slow counts as failed, so the job always ends and says so. */
async function step<T>(name: string, run: () => PromiseLike<{ data: T; error: unknown }>): Promise<{ data: T | null; error: unknown }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<{ data: null; error: unknown }>((resolve) => { timer = setTimeout(() => resolve({ data: null, error: new Error(`${name} took too long`) }), WAIT_MS); });
  try {
    return await Promise.race([Promise.resolve().then(run), slow]);
  } catch (error) {
    return { data: null, error };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Takes addresses, phones and old ride logs away on time, then gives drivers
 * their points. The database knows the days. The private part is first and
 * waits for nothing else. Only counts come back.
 */
export const GET = cronJob("ride-cleanup", async (supabase) => {
  const { data, error } = await supabase.rpc("ride_clean_up");
  if (error) throw error;
  const points = await step("Points for drivers", () => supabase.rpc("ride_award_points"));
  if (points.error) throw points.error;
  return { ...((data ?? {}) as Record<string, number>), points: Number(points.data ?? 0) };
});
