import { createServiceClient } from "@/lib/supabase/server";
import { deliveryFailureReason, mapTwilioStatus } from "@/lib/twilio";
import { isValidTwilioRequest } from "@/lib/webhook-verify";

/**
 * Twilio's delivery report for a text we sent (statusCallback). Twilio
 * accepting a text only means it was queued; this is where we learn it
 * reached the phone or failed, so officers can see failures.
 */

export async function POST(request: Request) {
  const formData = await request.formData();
  const params: Record<string, string> = {};
  formData.forEach((value, key) => {
    if (typeof value === "string") params[key] = value;
  });
  if (!isValidTwilioRequest(request, params)) {
    return new Response("Invalid signature", { status: 403 });
  }

  const sid = params.MessageSid ?? params.SmsSid;
  const mapped = mapTwilioStatus(params.MessageStatus ?? params.SmsStatus);
  if (!sid || !mapped) return new Response(null, { status: 204 });

  const supabase = await createServiceClient();
  const errorCode = params.ErrorCode || null;
  const update = {
    status: mapped,
    error_code: mapped === "failed" ? errorCode : null,
    error_message: mapped === "failed" ? deliveryFailureReason(errorCode) : null,
    updated_at: new Date().toISOString(),
  };

  // Our own delivery id, when the text was sent with one (signed with the address).
  const deliveryId = new URL(request.url).searchParams.get("d");
  const byId = deliveryId && /^[0-9a-f-]{36}$/i.test(deliveryId);

  // Reports can arrive out of order: never move "delivered" or "failed" back to "sent".
  let deliveries = byId
    ? supabase.from("message_deliveries").update({ ...update, provider_id: sid }).eq("id", deliveryId)
    : supabase.from("message_deliveries").update(update).eq("provider_id", sid);
  if (mapped === "sent") deliveries = deliveries.in("status", ["sending", "sent"]);
  else deliveries = deliveries.in("status", ["sending", "sent", "delivered", "failed"]);
  const { error } = await deliveries;
  if (error) return new Response("Could not record", { status: 500 }); // Twilio retries

  // Recruitment texts keep their own log.
  await supabase
    .from("pnm_texts")
    .update({ status: mapped === "failed" ? "failed" : mapped, error_message: update.error_message })
    .eq("twilio_sid", sid);

  return new Response(null, { status: 204 });
}
