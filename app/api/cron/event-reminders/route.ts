import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { createClient } from "@supabase/supabase-js";
import { createNotification } from "@/lib/notifications";
import { loadOrgTimeZones } from "@/lib/org-time-zone";
import { DEFAULT_TIME_ZONE, addDaysToKey, dateKeyInZone, formatEventWhen, todayInZone } from "@/lib/datetime";

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase service credentials missing");
  return createClient(url, key);
}

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getServiceClient();
  const now = new Date();
  // Pull a generous UTC window, then keep the events that start "tomorrow"
  // on each chapter's own calendar.
  const windowStart = new Date(now.getTime() - 12 * 3600_000).toISOString();
  const windowEnd = new Date(now.getTime() + 60 * 3600_000).toISOString();

  const { data: candidates, error } = await supabase
    .from("events")
    .select("id, org_id, title, starts_at, ends_at, status")
    .gte("starts_at", windowStart)
    .lt("starts_at", windowEnd)
    .neq("status", "cancelled");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const zones = await loadOrgTimeZones(supabase, (candidates ?? []).map((e) => String(e.org_id)));
  const events = (candidates ?? []).filter((e) => {
    const tz = zones.get(String(e.org_id)) ?? DEFAULT_TIME_ZONE;
    return dateKeyInZone(String(e.starts_at), tz) === addDaysToKey(todayInZone(tz, now), 1);
  });

  let notified = 0;
  for (const event of events ?? []) {
    const { data: members } = await supabase
      .from("org_members")
      .select("user_id")
      .eq("org_id", event.org_id)
      .eq("status", "active");

    for (const m of members ?? []) {
      const { error: notifyErr } = await createNotification(supabase, {
        userId: String(m.user_id),
        orgId: String(event.org_id),
        type: "event_reminder",
        title: `Tomorrow: ${event.title}`,
        body: `Starts ${formatEventWhen(String(event.starts_at), event.ends_at ? String(event.ends_at) : null, zones.get(String(event.org_id)) ?? DEFAULT_TIME_ZONE)}`,
        link: `/events/${event.id}`,
      });
      if (!notifyErr) notified += 1;
    }
  }

  return NextResponse.json({ notified, events: events.length, at: new Date().toISOString() });
}
