import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_RIDE_SETTINGS, readRideSettings } from "@/lib/rides/settings";
import { sendSms } from "@/lib/twilio";

export interface RideText { phone: string; status: "assigned" | "arrived" | "no_show"; rider_name: string | null; for_someone_else: boolean; driver_name: string; car: string; org_name: string }

/** Only this rider's own ride. No address, no link, and nothing about anyone else. */
export function rideTextBody(t: RideText, waitMinutes = DEFAULT_RIDE_SETTINGS.noShowMinutes): string {
  const whose = t.for_someone_else ? `${t.rider_name}'s` : "Your";
  switch (t.status) {
    case "assigned": return `${whose} ride is coming. ${t.driver_name} drives a ${t.car}. Be ready at the pickup point.`;
    case "arrived": return `${whose} ride is here. Look for ${t.driver_name} in a ${t.car}. The car waits ${waitMinutes} ${waitMinutes === 1 ? "minute" : "minutes"}.`;
    case "no_show": return `${whose} car had to leave. Open the ride page and tap Get back in line for the next one.`;
  }
}

/**
 * Tells riders what changed for them, at any hour: they asked for this ride, so
 * it goes out directly and not through notify(), which holds texts at night. It
 * doesn't count against the chapter's daily texts, so a busy chapter's riders
 * still hear. Someone who opted out gets none. Never throws: the ride page says
 * the same thing.
 */
export async function sendRideTexts(service: SupabaseClient, eventId: string): Promise<void> {
  try {
    const { data, error } = await service.rpc("ride_take_texts", { p_event_id: eventId });
    if (error) throw error;
    const texts = (data ?? []) as RideText[];
    if (!texts.length) return;
    const settings = readRideSettings((await service.rpc("ride_event_settings", { p_event_id: eventId })).data);
    const results = await Promise.all(texts.map((t) => sendSms(t.phone, rideTextBody(t, settings.noShowMinutes), { orgName: t.org_name }).catch(() => ({ status: "failed" }))));
    const failed = results.filter((r) => r.status === "failed").length;
    if (failed) console.error("[rides] texts not sent:", failed);
  } catch (err) {
    console.error("[rides] texts", (err as { code?: string })?.code ?? "failed");
  }
}
