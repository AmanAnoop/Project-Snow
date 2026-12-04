import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Claims a Stripe event id. Returns "new" when this delivery should be
 * processed and "duplicate" when it already was. Throws when the claim could
 * not be recorded, so the caller answers 500 and Stripe retries, instead of
 * processing an event it cannot de-duplicate.
 */
export async function claimStripeWebhookEvent(
  supabase: SupabaseClient,
  eventId: string,
): Promise<"new" | "duplicate"> {
  const { error } = await supabase.from("stripe_webhook_events").insert({ event_id: eventId });
  if (!error) return "new";
  if (error.code === "23505") return "duplicate";
  throw new Error(`Could not record Stripe event ${eventId}: ${error.message}`);
}

/** Gives the claim back after a failed run so Stripe's retry is processed. */
export async function releaseStripeWebhookEvent(supabase: SupabaseClient, eventId: string): Promise<void> {
  await supabase.from("stripe_webhook_events").delete().eq("event_id", eventId);
}
