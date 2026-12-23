import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isTwilioConfigured } from "@/lib/integrations";
import { sendMassSms, isOrgInQuietHours } from "@/lib/twilio";
import { can } from "@/lib/permissions";
import { getOrgRole } from "@/lib/point-access";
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
  const role = await getOrgRole(supabase, orgId, user.id);
  if (!role || !(can(role, "send_mass_texts") || can(role, "manage_recruitment"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (recipients.length > 500) {
    return NextResponse.json({ error: "Too many recipients for one send (limit 500)." }, { status: 400 });
  }

  if (!isTwilioConfigured()) {
    return NextResponse.json(
      { error: "Texting is not set up yet. The chapter owner can finish setup in Settings, under Integrations." },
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
