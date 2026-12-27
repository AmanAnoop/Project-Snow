import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isTwilioConfigured } from "@/lib/integrations";
import { sendMassSms, isOrgInQuietHours, mayTextRecruit } from "@/lib/twilio";
import { requireAnyPermission } from "@/lib/chat-access";
import { getOrgSmsDisplayName } from "@/lib/sms-branding";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, recipients, body: messageBody, campaign } = await request.json();

  if (!orgId || !recipients?.length || !messageBody) {
    return NextResponse.json({ error: "orgId, recipients, and body are required" }, { status: 400 });
  }

  // Texting recruits is for the officers who run recruitment or mass
  // messaging, in an organization they actively belong to.
  const denied = await requireAnyPermission(supabase, orgId, ["send_mass_texts", "manage_recruitment"]);
  if (denied) return denied;
  if (recipients.length > 500) {
    return NextResponse.json({ error: "Too many recipients for one send (limit 500)." }, { status: 400 });
  }

  if (!isTwilioConfigured()) {
    return NextResponse.json(
      { error: "Texting isn't turned on yet. Ask the TouseOS team to turn it on." },
      { status: 503 },
    );
  }

  // Enforce quiet hours
  if ((await isOrgInQuietHours(orgId))) {
    return NextResponse.json({
      error: "It is quiet hours (9 PM to 9 AM), so texts can't be sent right now. Try again after 9 AM.",
    }, { status: 429 });
  }

  // Verify all recipients are opted in and not opted out
  const phoneNumbers = recipients.map((r: { phone: string }) => r.phone);
  const { data: leads } = await supabase
    .from("pnm_leads")
    .select("id, phone, full_name, communication_consent, opted_out")
    .eq("org_id", orgId)
    .in("phone", phoneNumbers);

  const eligible = (leads ?? []).filter(
    (l: Record<string, unknown>) => l.communication_consent && !l.opted_out,
  );

  if (eligible.length === 0) {
    return NextResponse.json({ error: "No eligible opted-in recipients" }, { status: 400 });
  }

  // Asked once before anything is sent or written down. Every text is checked again as it goes.
  if ((await mayTextRecruit(orgId, String(eligible[0].phone))) === null) {
    return NextResponse.json({ error: "We couldn't check whether these people agreed to texts. Nothing was sent. Try again in a few minutes." }, { status: 503 });
  }

  // Audit log before sending
  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "mass_sms_sent",
    resource_type: "pnm_texts",
    metadata: {
      recipient_count: eligible.length,
      campaign,
      body_preview: messageBody.slice(0, 100),
    },
  });

  const orgName = await getOrgSmsDisplayName(supabase, orgId);
  const results = await sendMassSms(
    eligible.map((l: Record<string, unknown>) => ({
      phone: String(l.phone),
      name: String(l.full_name),
    })),
    messageBody,
    undefined,
    { orgName, orgId, trackDelivery: true },
  );

  // Record each message
  const textRows = eligible.map((lead: Record<string, unknown>, i: number) => ({
    org_id: orgId,
    sent_by: user.id,
    pnm_id: lead.id,
    to_phone: String(lead.phone),
    body: messageBody,
    twilio_sid: results[i]?.sid ?? null,
    status: results[i]?.status ?? "failed",
    is_mass_send: true,
    campaign: campaign ?? null,
    sent_at: new Date().toISOString(),
    error_message: results[i]?.error ?? null,
  }));

  await supabase.from("pnm_texts").insert(textRows);

  const delivered = results.filter((r) => r.sid).length;
  const failed = results.length - delivered;

  return NextResponse.json({
    success: true,
    delivered,
    failed,
    total: eligible.length,
  });
}
