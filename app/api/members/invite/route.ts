import { memberJoinUrl } from "@/lib/invite-links";
import { requestOrigin } from "@/lib/auth-providers";
import { getPublicAppOrigin } from "@/lib/supabase/public-config";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { sendInviteEmail } from "@/lib/email";
import { isTwilioConfigured } from "@/lib/integrations";
import { sendSms, isOrgInQuietHours } from "@/lib/twilio";
import { can, GREEK_ROLES, SPORTS_ROLES, type RoleName } from "@/lib/permissions";

const MAX_INVITES = 100;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Executive roles are assigned in Settings, never by an invite. */
const NOT_INVITABLE = new Set(["owner", "president", "vice_president", "treasurer", "advisor", "university_admin", "campus_rec_admin"]);
const KNOWN_ROLES = new Set<string>([...GREEK_ROLES, ...SPORTS_ROLES]);

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, email, emails, phone, phones, role, sendSms: sendSmsInvite } = await request.json();
  const emailList = Array.isArray(emails)
    ? [...new Set(emails.map((e: string) => String(e).trim().toLowerCase()).filter(Boolean))] as string[]
    : email
      ? [String(email).trim().toLowerCase()]
      : [];
  if (!orgId || emailList.length === 0) {
    return NextResponse.json({ error: "orgId and at least one email required" }, { status: 400 });
  }
  if (emailList.length > MAX_INVITES) {
    return NextResponse.json({ error: `Invite at most ${MAX_INVITES} people at a time` }, { status: 400 });
  }
  const invitedRole = String(role ?? "general_member");
  if (!KNOWN_ROLES.has(invitedRole) || NOT_INVITABLE.has(invitedRole)) {
    return NextResponse.json(
      { error: "That role cannot be given by an invite. Invite as a member, then set the role in Settings." },
      { status: 400 },
    );
  }

  // Verify caller is an officer
  const { data: membership } = await supabase
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();

  if (!membership || !can(String(membership.role) as RoleName, "edit_roster")) {
    return NextResponse.json({ error: "Only officers who manage the roster can invite members" }, { status: 403 });
  }

  // People already on the roster are not added a second time.
  const { data: rosterRows } = await supabase
    .from("member_profiles")
    .select("email")
    .eq("org_id", orgId);
  const onRoster = new Set((rosterRows ?? []).map((r) => String(r.email ?? "").toLowerCase()));

  const { data: org } = await supabase.from("organizations").select("name, invite_code").eq("id", orgId).single();
  const phoneList = Array.isArray(phones)
    ? phones.map((p: string) => String(p).trim()).filter(Boolean)
    : phone
      ? [String(phone).trim()]
      : [];
  // Falls back to the host the officer is on, so links never point at localhost.
  const appUrl = getPublicAppOrigin(requestOrigin(request));
  const joinLink = memberJoinUrl(appUrl, org?.invite_code);
  const smsAllowed = Boolean(sendSmsInvite) && isTwilioConfigured() && !(await isOrgInQuietHours(orgId));

  const results: Array<{ email: string; ok: boolean; error?: string; smsSent?: boolean }> = [];
  let sentCount = 0;
  let smsSentCount = 0;

  for (let i = 0; i < emailList.length; i++) {
    const targetEmail = emailList[i];
    const targetPhone = phoneList[i] ?? null;
    if (!EMAIL_RE.test(targetEmail)) {
      results.push({ email: targetEmail, ok: false, error: "Not a valid email address" });
      continue;
    }
    if (onRoster.has(targetEmail)) {
      results.push({ email: targetEmail, ok: false, error: "Already on the roster" });
      continue;
    }
    const { data: profile, error } = await supabase.from("member_profiles").insert({
      org_id: orgId,
      full_name: targetEmail.split("@")[0],
      email: targetEmail,
      phone: targetPhone || null,
      role: invitedRole,
      membership_status: "pending_invite",
    }).select().single();

    if (error) {
      results.push({ email: targetEmail, ok: false, error: error.message });
      continue;
    }

    const emailResult = await sendInviteEmail({
      to: targetEmail,
      orgName: org?.name ?? "your chapter",
      inviteCode: org?.invite_code ?? "",
      appUrl,
    });
    if (emailResult.sent) sentCount++;

    let smsSent = false;
    if (smsAllowed && targetPhone) {
      const smsBody = `You're invited to join ${org?.name ?? "the chapter"} on TouseOS. Join here: ${joinLink}`;
      const smsResult = await sendSms(targetPhone, smsBody, { orgName: org?.name ?? undefined, orgId });
      smsSent = Boolean(smsResult.sid);
      if (smsSent) smsSentCount += 1;
    }

    await supabase.from("audit_logs").insert({
      org_id: orgId,
      actor_id: user.id,
      action: "member_invited",
      resource_type: "member_profiles",
      resource_id: profile.id,
      metadata: { email: targetEmail, phone: targetPhone, role, org_name: org?.name, smsSent },
    });

    results.push({ email: targetEmail, ok: true, smsSent });
  }

  const okCount = results.filter((r) => r.ok).length;

  return NextResponse.json({
    success: okCount > 0,
    inviteCode: org?.invite_code,
    invited: okCount,
    emailsSent: sentCount,
    smsSent: smsSentCount,
    twilioConfigured: isTwilioConfigured(),
    results,
    message: okCount > 0
      ? `Invited ${okCount} member${okCount > 1 ? "s" : ""}${sentCount ? ` (${sentCount} email${sentCount > 1 ? "s" : ""})` : ""}${smsSentCount ? ` · ${smsSentCount} SMS` : ""}. Share join link or code ${org?.invite_code}.`
      : "Could not send invites. Check that emails are not already on the roster.",
  });
}
