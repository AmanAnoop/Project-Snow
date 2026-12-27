import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { RIDE_SETTING_RANGE, readRideSettings, type RideSettings } from "@/lib/rides/settings";

const access = { permission: "manage_rides", feature: "safe_rides" } as const;
const changes = z.object(Object.fromEntries(Object.entries(RIDE_SETTING_RANGE).map(([key, [least, most]]) => [key, z.number().min(least).max(most).optional()]))).strict();

/** The chapter's numbers, with the usual one wherever it changed nothing. */
export const GET = orgRoute({ ...access, query: z.object({ orgId: uuid }) }, async ({ supabase, orgId }) => {
  const { data, error } = await supabase.rpc("ride_read_settings", { p_org_id: orgId });
  if (error) throw error;
  return NextResponse.json({ settings: readRideSettings(data?.options), points: data?.points === true }, { headers: { "Cache-Control": "no-store" } });
});

/** Only the numbers that changed. The others stay as they are now, also when another officer just changed them. */
export const PATCH = orgRoute({ ...access, body: z.object({ orgId: uuid, changes }) }, async ({ supabase, orgId, body }) => {
  const { data, error } = await supabase.rpc("ride_save_settings", { p_org_id: orgId, p_changes: body.changes as Partial<RideSettings> });
  if (error) throw error;
  return NextResponse.json({ settings: readRideSettings(data) });
});
