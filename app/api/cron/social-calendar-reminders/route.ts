import { cronJob, notifyOnce, collectPages } from "@/lib/cron-auth";

export const GET = cronJob("social-calendar-reminders", async (supabase) => {

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = tomorrow.toISOString().slice(0, 10);

  const posts = await collectPages((first, last) => supabase
    .from("social_calendar")
    .select("id, org_id, title, scheduled_date")
    .eq("status", "scheduled")
    .eq("scheduled_date", tomorrowStr).order("id").range(first, last));


  let notified = 0;
  for (const post of posts ?? []) {
    const officers = await collectPages((first, last) => supabase
      .from("org_members")
      .select("user_id")
      .eq("org_id", post.org_id)
      .in("role", ["owner", "president", "vice_president", "social_chair"])
      .neq("status", "removed").order("id").range(first, last));

    for (const officer of officers ?? []) {
      const sent = await notifyOnce(supabase, "social-calendar-reminders", `${post.id}:${post.scheduled_date}`, {
        userId: String(officer.user_id),
        orgId: String(post.org_id),
        type: "social_calendar",
        title: `Post tomorrow: ${post.title}`,
        body: `Scheduled for ${post.scheduled_date}`,
        link: "/social-calendar",
      });
      if (sent) notified += 1;
    }
  }

  return { notified, posts: posts?.length ?? 0, at: new Date().toISOString() };
});
