import { NextResponse } from "next/server";
import { z } from "zod";
import { fastEventsOn } from "@/app/api/events/fast-event";
import { hasAnyPermission } from "@/app/api/events/permission-check";
import { coHostsOn } from "@/lib/event-cohosts";
import { isEventType } from "@/lib/event-safety";
import { createClient, createServiceClient } from "@/lib/supabase/server";

const query = z.object({ org_id: z.string().uuid() });

/**
 * What the fast "New event" page starts from: whether this chapter has it
 * (`fast_events`), the chapter's usual place, and its last event for "Same as
 * last time". Officers who can manage events only; anyone else gets the full
 * form, which the database already guards.
 */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json({ error: "org_id required" }, { status: 400 });
  const orgId = parsed.data.org_id;

  const service = await createServiceClient();
  const [allowed, on, coHosts] = await Promise.all([
    hasAnyPermission(supabase, orgId, ["manage_events"]),
    fastEventsOn(service, orgId),
    // When this can't be read, the page simply doesn't offer co-hosts.
    coHostsOn(service, orgId).then((yes) => yes === true),
  ]);
  if (!on || allowed !== true) return NextResponse.json({ enabled: false });

  // The person's own view of the chapter's events (row security applies).
  const { data, error } = await supabase.from("events")
    .select("title, type, location, status")
    .eq("org_id", orgId)
    .neq("status", "cancelled")
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) return NextResponse.json({ enabled: true, usualPlace: null, last: null, coHosts });

  const rows = (data ?? []).filter((e) => isEventType(e.type));
  const counts = new Map<string, number>();
  for (const e of rows) {
    const place = String(e.location ?? "").trim();
    if (place) counts.set(place, (counts.get(place) ?? 0) + 1);
  }
  const usualPlace = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  // Safety answers are never carried over, so only what the page shows.
  const last = rows[0] ? { title: rows[0].title, type: rows[0].type, location: rows[0].location ?? null } : null;
  return NextResponse.json({ enabled: true, usualPlace, last, coHosts });
}
