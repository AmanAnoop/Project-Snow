import { cronJob, notifyOnce, collectPages } from "@/lib/cron-auth";
import { getJobTimeZones } from "../time-zones";
import { DEFAULT_TIME_ZONE, addDaysToKey, dateKeyInZone, formatEventWhen, todayInZone } from "@/lib/datetime";

export const GET = cronJob("event-reminders", async (supabase) => {

  const now = new Date();
  // Pull a generous UTC window, then keep the events that start "tomorrow"
  // on each chapter's own calendar.
  const windowStart = new Date(now.getTime() - 12 * 3600_000).toISOString();
  const windowEnd = new Date(now.getTime() + 60 * 3600_000).toISOString();

  const candidates = await collectPages((first, last) => supabase
    .from("events")
    .select("id, org_id, title, starts_at, ends_at, status")
    .gte("starts_at", windowStart)
    .lt("starts_at", windowEnd)
    .neq("status", "cancelled").order("id").range(first, last));


  const zones = await getJobTimeZones(supabase, (candidates ?? []).map((e) => String(e.org_id)));
  const events = (candidates ?? []).filter((e) => {
    const tz = zones.get(String(e.org_id)) ?? DEFAULT_TIME_ZONE;
    return dateKeyInZone(String(e.starts_at), tz) === addDaysToKey(todayInZone(tz, now), 1);
  });

  let notified = 0;
  for (const event of events ?? []) {
    const members = await collectPages((first, last) => supabase
      .from("org_members")
      .select("user_id")
      .eq("org_id", event.org_id)
      .eq("status", "active").order("id").range(first, last));

    for (const m of members ?? []) {
      const sent = await notifyOnce(supabase, "event-reminders", `${event.id}:${event.starts_at}`, {
        userId: String(m.user_id),
        orgId: String(event.org_id),
        type: "event_reminder",
        title: `Tomorrow: ${event.title}`,
        body: `Starts ${formatEventWhen(String(event.starts_at), event.ends_at ? String(event.ends_at) : null, zones.get(String(event.org_id)) ?? DEFAULT_TIME_ZONE)}`,
        link: `/events/${event.id}`,
      });
      if (sent) notified += 1;
    }
  }

  return { notified, events: events.length, at: new Date().toISOString() };
});
