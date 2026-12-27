import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { uuid } from "@/lib/api/org-route";
import { dispatchRides, matchIfDue } from "@/lib/rides/dispatch";
import type { DriverView } from "@/lib/rides/driver-view";
import { fallbackDriveMinutes, type RidePoint } from "@/lib/rides/match";
import { sendRideTexts } from "@/lib/rides/texts";
import { readRideSettings } from "@/lib/rides/settings";

export const driverSignUp = z.object({
  action: z.literal("sign_up"), firstName: z.string().trim().min(1).max(80), phone: z.string().trim().max(40), car: z.string().trim().min(1).max(120),
  seats: z.number().int().min(1).max(12), confirmed: z.literal(true),
});

/** What a driver's screen can do. A member and an outside driver send the same things. */
export const driverActions = [
  z.object({ action: z.literal("view") }),
  /** The phone says where the car is, about every ten seconds during a drive. */
  z.object({ action: z.literal("place"), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
  z.object({ action: z.enum(["on", "off", "back", "problem", "arrived"]) }),
  z.object({ action: z.enum(["picked_up", "no_show", "dropped_off"]), requestId: uuid }),
] as const;
export type DriverAction = { action: string; requestId?: string; lat?: number; lng?: number };

/** Which driver: a member by their session, an outside driver by their phone's token. */
export interface DriverKey { eventId: string | null; tokenHash: string | null }

async function readView(client: SupabaseClient, key: DriverKey): Promise<DriverView | null> {
  const { data, error } = await client.rpc("ride_driver_view", { p_event_id: key.eventId, p_token_hash: key.tokenHash });
  if (error) throw error;
  return data as DriverView | null;
}

/** The way back from the last stop, so the next riders are chosen just before the car is there. */
async function noteWayBack(service: SupabaseClient, eventId: string, driverId: string, from: RidePoint | null) {
  const { data: night } = await service.rpc("ride_dispatch_input", { p_event_id: eventId });
  if (!night) return;
  const settings = readRideSettings(night.settings);
  const minutes = from ? fallbackDriveMinutes(from, night.pickup, settings) : settings.tripMinutes / 2;
  await service.rpc("ride_set_back", { p_driver_id: driverId, p_back_at: new Date(Date.now() + minutes * 60_000).toISOString() });
}

/** Does it, sends cars where the line changed, and answers with the driver's screen as it is now. */
export async function driverAction(client: SupabaseClient, service: SupabaseClient, key: DriverKey, ask: DriverAction): Promise<DriverView | null> {
  const view = await act(client, service, key, ask);
  if (!view) return null;
  const { data } = await service.rpc("ride_event_settings", { p_event_id: view.event_id });
  return { ...view, no_show_minutes: readRideSettings(data).noShowMinutes };
}

async function act(client: SupabaseClient, service: SupabaseClient, key: DriverKey, ask: DriverAction): Promise<DriverView | null> {
  if (ask.action === "view") {
    const view = await readView(client, key);
    if (view) await matchIfDue(service, view.event_id);
    return view?.stage === "waiting" ? readView(client, key) : view;
  }
  if (ask.action === "place") {
    const { error } = await client.rpc("ride_driver_place", { p_event_id: key.eventId, p_token_hash: key.tokenHash, p_lat: ask.lat, p_lng: ask.lng });
    if (error) throw error;
    return null;
  }
  // The address goes when they are home, so it is read before.
  const before = ask.action === "dropped_off" ? await readView(client, key) : null;
  const duty = ["on", "off", "back", "problem"].includes(ask.action);
  const { data: eventId, error } = duty
    ? await client.rpc("ride_driver_duty", { p_event_id: key.eventId, p_token_hash: key.tokenHash, p_action: ask.action })
    : await client.rpc("ride_driver_step", { p_event_id: key.eventId, p_token_hash: key.tokenHash, p_request_id: ask.requestId ?? null, p_step: ask.action });
  if (error) throw error;
  const after = await readView(client, key);
  if (before?.stage === "driving" && after?.stage === "waiting") {
    const { lat, lng } = before.stop;
    await noteWayBack(service, eventId as string, after.driver_id, lat === null || lng === null ? null : { lat, lng }).catch(() => {});
  }
  if (after?.stage !== "waiting" && ask.action !== "problem") {
    if (ask.action === "arrived" || ask.action === "no_show") await sendRideTexts(service, eventId as string);
    return after;
  }
  await dispatchRides(service, eventId as string);
  return readView(client, key);
}
