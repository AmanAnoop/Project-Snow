import { createServiceClient } from "@/lib/supabase/server";
import { isOptIn, isOptOut, isHelpRequest } from "@/lib/twilio";
import { normalizePhone } from "@/lib/phone";
import { isValidTwilioRequest } from "@/lib/webhook-verify";

// Twilio webhook for inbound SMS (STOP/HELP handling)
export async function POST(request: Request) {
  const formData = await request.formData();
  const params: Record<string, string> = {};
  formData.forEach((value, key) => {
    if (typeof value === "string") params[key] = value;
  });
  if (!isValidTwilioRequest(request, params)) {
    return new Response("Invalid signature", { status: 403 });
  }

  const from = formData.get("From") as string;
  const body = formData.get("Body") as string;

  const supabase = await createServiceClient();
  const phone = normalizePhone(from);

  if (isOptOut(body ?? "")) {
    // Platform-wide: covers members, parents and alumni, not only recruits.
    if (phone) {
      await supabase.from("sms_opt_outs").upsert(
        { phone, opted_out_at: new Date().toISOString(), source: "stop_reply" },
        { onConflict: "phone" },
      );
    }
    // Leads store numbers in whatever format they were typed, so match both.
    await supabase
      .from("pnm_leads")
      .update({
        opted_out: true,
        opted_out_at: new Date().toISOString(),
      })
      .in("phone", [...new Set([from, phone, phone?.replace(/^\+1/, "")].filter(Boolean) as string[])]);

    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Message>You have been unsubscribed and will receive no further messages. Reply HELP for help.</Message></Response>`,
      { headers: { "Content-Type": "text/xml" } },
    );
  }

  if (isOptIn(body ?? "")) {
    if (phone) await supabase.from("sms_opt_outs").delete().eq("phone", phone);
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Message>You are subscribed again. Reply STOP to opt out.</Message></Response>`,
      { headers: { "Content-Type": "text/xml" } },
    );
  }

  if (isHelpRequest(body ?? "")) {
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Message>TouseOS: You are receiving messages from a college chapter using TouseOS. Reply STOP to opt out at any time. Msg &amp; data rates may apply.</Message></Response>`,
      { headers: { "Content-Type": "text/xml" } },
    );
  }

  // Log inbound for conversation tracking
  await supabase.from("pnm_texts").insert({
    org_id: null,
    to_phone: from,
    body,
    status: "delivered",
    is_mass_send: false,
    sent_at: new Date().toISOString(),
  });

  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`,
    { headers: { "Content-Type": "text/xml" } },
  );
}
