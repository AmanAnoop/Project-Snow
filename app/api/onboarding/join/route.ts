import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { activeOrgCookieHeader } from "@/lib/active-org-cookie";
import { homePathForOrgType } from "@/lib/resolve-home";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { inviteCode } = await request.json();
  if (!inviteCode?.trim()) {
    return NextResponse.json({ error: "inviteCode required" }, { status: 400 });
  }

  const service = await createServiceClient();
  const code = inviteCode.trim().toUpperCase();

  const { data, error } = await service.rpc("join_org_by_invite_code", {
    p_user_id: user.id,
    p_invite_code: code,
  });

  if (error) {
    if (error.message?.includes("membership_removed")) {
      return NextResponse.json(
        { error: "You were removed from this organization. Ask an officer to add you back." },
        { status: 403 },
      );
    }

    const { data: org } = await service
      .from("organizations")
      .select("id, name, type, invite_code")
      .eq("invite_code", code)
      .maybeSingle();
    if (!org) return NextResponse.json({ error: "Invalid invite code" }, { status: 404 });

    // Never overwrite an existing membership: that would re-activate a removed
    // member or reset an officer's role.
    const { data: existingMembership } = await service
      .from("org_members")
      .select("status")
      .eq("org_id", org.id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (existingMembership?.status === "removed") {
      return NextResponse.json(
        { error: "You were removed from this organization. Ask an officer to add you back." },
        { status: 403 },
      );
    }
    if (!existingMembership) {
      const { error: insertErr } = await service.from("org_members").insert({
        org_id: org.id,
        user_id: user.id,
        role: "general_member",
        status: "active",
      });
      if (insertErr) return NextResponse.json({ error: "Could not join organization" }, { status: 500 });
    }

    const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).single();
    const { data: existing } = await service
      .from("member_profiles")
      .select("id")
      .eq("org_id", org.id)
      .eq("user_id", user.id)
      .maybeSingle();
    // Claim the roster row this person was invited or imported as, if any.
    const { data: invitedRow } = !existing && user.email
      ? await service
          .from("member_profiles")
          .select("id")
          .eq("org_id", org.id)
          .is("user_id", null)
          .ilike("email", user.email)
          .limit(1)
          .maybeSingle()
      : { data: null };
    if (!existing && invitedRow) {
      await service
        .from("member_profiles")
        .update({ user_id: user.id, membership_status: "active" })
        .eq("id", invitedRow.id);
    } else if (!existing) {
      await service.from("member_profiles").insert({
        org_id: org.id,
        user_id: user.id,
        full_name: profile?.full_name ?? "Member",
        email: user.email ?? "member@local",
        role: "general_member",
        membership_status: "active",
      });
    }
    const { data: memberRow } = await service
      .from("member_profiles")
      .select("phone, major, hometown, emergency_contact_name")
      .eq("org_id", org.id)
      .eq("user_id", user.id)
      .maybeSingle();
    const needsProfile = !memberRow?.phone && !memberRow?.major && !memberRow?.hometown && !memberRow?.emergency_contact_name;
    const redirectTo = homePathForOrgType(org.type);
    const res = NextResponse.json({ org, redirectTo, needsProfile });
    res.headers.set("Set-Cookie", activeOrgCookieHeader(org.id));
    return res;
  }

  const joined = data as { id?: string; type?: string; org_id?: string } | null;
  const orgId = joined?.id ?? joined?.org_id;
  let orgType = joined?.type;
  if (orgId && !orgType) {
    const { data: orgRow } = await service.from("organizations").select("type").eq("id", orgId).single();
    orgType = orgRow?.type;
  }
  let needsProfile = false;
  if (orgId) {
    const { data: memberRow } = await service
      .from("member_profiles")
      .select("phone, major, hometown, emergency_contact_name")
      .eq("org_id", orgId)
      .eq("user_id", user.id)
      .maybeSingle();
    needsProfile = !memberRow?.phone && !memberRow?.major && !memberRow?.hometown && !memberRow?.emergency_contact_name;
  }
  const redirectTo = homePathForOrgType(orgType);
  const res = NextResponse.json({ org: data, redirectTo, needsProfile });
  if (orgId) res.headers.set("Set-Cookie", activeOrgCookieHeader(orgId));
  return res;
}
