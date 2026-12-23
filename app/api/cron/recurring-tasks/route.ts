import { cronJob } from "@/lib/cron-auth";

export const GET = cronJob("recurring-tasks", async (supabase) => {
  let cloned = 0;
  for (;;) {
    const { data, error } = await supabase.rpc("clone_completed_tasks");
    if (error) throw error;
    const batch = Number(data);
    cloned += batch;
    if (batch < 100) break;
  }
  return { cloned, at: new Date().toISOString() };
});
