import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";

const DAY = 24 * 60 * 60_000;

/** This week's events. Officers see each one, so they can turn rides on. Members see the ones that have rides. */
export const GET = orgRoute({ query: z.object({ orgId: uuid }), feature: "safe_rides" }, async ({ supabase, orgId }) => {
  const from = new Date(Date.now() - DAY).toISOString();
  const [events, manages] = await Promise.all([
    supabase.from("events").select("id, title, starts_at, status").eq("org_id", orgId).gte("starts_at", from).lte("starts_at", new Date(Date.now() + 7 * DAY).toISOString()).order("starts_at").limit(50),
    supabase.rpc("has_permission", { p_org_id: orgId, p_permission: "manage_rides" }),
  ]);
  if (events.error) throw events.error;
  if (manages.error) throw manages.error;
  const shown = (events.data ?? []).filter((e) => e.status !== "cancelled");
  const rides = await supabase.rpc("ride_events_on", { p_event_ids: shown.map((e) => e.id) });
  if (rides.error) throw rides.error;
  const byEvent = new Map(((rides.data ?? []) as Array<{ event_id: string; is_open: boolean; driving: boolean }>).map((r) => [r.event_id, r]));
  const manage = manages.data === true;
  return NextResponse.json({
    manage,
    events: shown.filter((e) => manage || byEvent.get(e.id)?.is_open).map((e) => ({ id: e.id, title: e.title, startsAt: e.starts_at, on: byEvent.get(e.id)?.is_open ?? false, driving: byEvent.get(e.id)?.driving ?? false })),
  }, { headers: { "Cache-Control": "no-store" } });
});
