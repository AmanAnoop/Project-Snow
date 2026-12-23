import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import { isTwilioConfigured } from "@/lib/integrations";
import { sendSms } from "@/lib/twilio";
import { getOrgSmsDisplayName } from "@/lib/sms-branding";

/** POST — send a test SMS to the signed-in officer's phone (integration smoke test). */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!isTwilioConfigured()) {
    return NextResponse.json(
      { error: "Texting is not set up yet." },
      { status: 503 },
    );
  }

  const { orgId } = await request.json();
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const denied = await requirePermission(supabase, orgId, "send_mass_texts");
  if (denied) return denied;

  // Phone numbers are private (migration 218); this returns the caller's own row.
  const { data: profile } = await supabase
    .rpc("my_member_profile", { p_org_id: orgId })
    .maybeSingle();

  const phone = (profile as { phone?: string | null } | null)?.phone?.trim();
  if (!phone) {
    return NextResponse.json(
      { error: "Add your phone number on your profile before sending a test SMS." },
      { status: 400 },
    );
  }

  const orgName = await getOrgSmsDisplayName(supabase, orgId);
  const result = await sendSms(phone, "TouseOS test from your chapter workspace.", { orgName, orgId: orgId });

  if (result.status === "failed" || result.error) {
    return NextResponse.json({ error: result.error ?? "SMS failed" }, { status: 502 });
  }

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "twilio_test_sms",
    resource_type: "integrations",
    metadata: { sid: result.sid },
  });

  return NextResponse.json({ ok: true, sid: result.sid, to: phone });
}
