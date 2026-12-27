import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createServiceClient } from "@/lib/supabase/server";
import { limitPublicRequest } from "@/lib/rate-limit";

export async function POST(request: Request) {
  const limited = limitPublicRequest(request, "join-interest", { limit: 10, windowMs: 60_000 });
  if (limited) return limited;
  const body = await request.json();
  const {
    inviteCode,
    fullName,
    email,
    phone,
    classYear,
    major,
    hometown,
    instagramHandle,
    referralSource,
    interests,
    smsConsent,
    campaign,
    referredByMember,
  } = body;

  if (!inviteCode || !fullName?.trim()) {
    return NextResponse.json({ error: "inviteCode and fullName required" }, { status: 400 });
  }

  const supabase = await createServiceClient();
  // The public page is addressed by join_slug, not the member invite code.
  let { data: org, error: orgErr } = await supabase
    .from("organizations")
    .select("id, name")
    .eq("join_slug", String(inviteCode).trim().toLowerCase())
    .maybeSingle();

  // 42703 = join_slug column missing: migration 063 not applied yet, so the
  // page is still addressed by invite code.
  if (orgErr?.code === "42703") {
    const legacy = await supabase
      .from("organizations")
      .select("id, name")
      .eq("invite_code", String(inviteCode).trim().toUpperCase())
      .maybeSingle();
    org = legacy.data;
    orgErr = legacy.error;
  }

  if (orgErr || !org) {
    return NextResponse.json({ error: "This link is no longer valid" }, { status: 404 });
  }

  const interestList = Array.isArray(interests)
    ? interests.map((s: string) => String(s).toLowerCase().trim()).filter(Boolean).slice(0, 15)
    : typeof interests === "string"
      ? interests.split(/[,;]/).map((s) => s.trim().toLowerCase()).filter(Boolean).slice(0, 15)
      : [];

  let activeMemberConnection: string | null = null;
  if (referredByMember) {
    const refId = String(referredByMember);
    const { data: refMember } = await supabase
      .from("member_profiles")
      .select("full_name")
      .eq("org_id", org.id)
      .eq("id", refId)
      .maybeSingle();
    activeMemberConnection = refMember?.full_name ?? refId;
  }

  // One database function matches an earlier sign-up by email or phone, so
  // sending the form again updates that recruit instead of adding another.
  const { error } = await supabase.rpc("submit_pnm_interest", {
    p_org_id: org.id,
    p_lead: {
      full_name: fullName.trim(),
      email: email?.trim() || null,
      phone: phone?.trim() || null,
      instagram_handle: instagramHandle?.replace(/^@/, "") || null,
      class_year: classYear || null,
      major: major || null,
      hometown: hometown || null,
      referral_source: referralSource || null,
      active_member_connection: activeMemberConnection,
      interests: interestList,
      communication_consent: Boolean(smsConsent),
      campaign: campaign || null,
    },
  });

  if (error) return dbError(error, { where: "join.interest", fallback: "We couldn't save that. Please try again." });

  // Nothing about the saved record goes back to a signed-out visitor.
  return NextResponse.json({ success: true, orgName: org.name }, { status: 201 });
}
