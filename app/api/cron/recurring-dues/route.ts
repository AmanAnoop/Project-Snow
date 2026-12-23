import { collectPages, cronJob } from "@/lib/cron-auth";

export const GET = cronJob("recurring-dues", async (supabase) => {
  const now = new Date().toISOString();
  const items = await collectPages((first, last) => supabase.from("payment_items")
    .select("id").eq("recurring", true).order("id").range(first, last));
  let generated = 0;
  let failed = 0;
  for (const item of items) {
    const { data, error } = await supabase.rpc("post_recurring_dues", { p_item: item.id, p_now: now });
    if (error) failed += 1;
    else generated += Number(data);
  }
  if (failed) throw new Error("Some dues could not be posted");
  return { generated, itemsProcessed: items.length, at: now };
});
