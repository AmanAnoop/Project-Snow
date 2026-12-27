import { randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import type { Permission } from "@/lib/permissions";
import { colorsForOrgStorage } from "@/lib/chapter-theme";
import { getGreekOrgById } from "@/lib/greek-letter-orgs";
import { getProductId } from "@/lib/org-product";
import { getUniversityById } from "@/lib/university-colors";
import { fetchOrganizationById } from "@/lib/org-select";
import {
  isMissingPlatformPlanColumn,
  withPlatformPlanDefaults,
} from "@/lib/platform-plan-columns";

/**
 * Chapter settings use the shared manage_org_settings permission, the same
 * check as the database policy (migration 105). The invite code and the
 * reimbursement limit have narrower permissions of their own (migration 372),
 * and the database holds both lines too (063 and 095).
 */
const LIMIT_KEY = "reimbursement_exec_threshold";

/** Letters and digits that are hard to mistake for one another. */
const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function newInviteCode(): string {
  return Array.from({ length: 10 }, () => INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)]).join("");
}

/**
 * Platform-owned keys (module switches, suspension, Stripe status) are never
 * taken from an organization admin's request.
 */
function chapterOwnedSettings(patch: unknown): Record<string, unknown> {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return {};
  return Object.fromEntries(
    Object.entries(patch).filter(([key]) => !key.startsWith("platform_") && key !== "stripe_connect"),
  );
}

/** Null when they may. "Couldn't check" is passed on as it is, never as a no. */
async function refusal(supabase: Awaited<ReturnType<typeof createClient>>, orgId: string, permission: Permission, why: string) {
  const denied = await requirePermission(supabase, orgId, permission);
  return denied?.status === 403 ? NextResponse.json({ error: why }, { status: 403 }) : denied;
}

async function membershipRole(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  orgId: string,
) {
  const { data } = await supabase
    .from("org_members")
    .select("role")
    .eq("user_id", userId)
    .eq("org_id", orgId)
    .not("status", "in", "(removed,pending_invite)")
    .maybeSingle();
  return String(data?.role ?? "");
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const role = await membershipRole(supabase, user.id, orgId);
  if (!role) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { data: org, error } = await fetchOrganizationById(supabase, orgId);

  if (error || !org) return NextResponse.json({ error: "Org not found" }, { status: 404 });

  // org_members has no foreign key to profiles or member_profiles (both point
  // at auth.users), so PostgREST cannot embed them: the embedded query failed
  // and the Members tab showed 0. Load the three tables and join here.
  const { data: rows, error: membersError } = await supabase
    .from("org_members")
    .select("*")
    .eq("org_id", orgId)
    .order("joined_at");
  if (membersError) return NextResponse.json({ error: membersError.message }, { status: 500 });

  const userIds = [...new Set((rows ?? []).map((m) => String(m.user_id)).filter(Boolean))];
  const [profilesRes, rosterRes] = userIds.length
    ? await Promise.all([
        supabase.from("profiles").select("id, full_name, preferred_name, avatar_url").in("id", userIds),
        supabase.from("member_profiles").select("id, user_id, full_name, email").eq("org_id", orgId).in("user_id", userIds),
      ])
    : [{ data: [] }, { data: [] }];
  const profileById = new Map((profilesRes.data ?? []).map((p) => [String(p.id), p]));
  const rosterByUser = new Map((rosterRes.data ?? []).map((p) => [String(p.user_id), p]));
  const members = (rows ?? []).map((m) => {
    const roster = rosterByUser.get(String(m.user_id)) ?? null;
    return {
      ...m,
      profiles: profileById.get(String(m.user_id)) ?? null,
      member_profiles: roster,
    };
  });

  return NextResponse.json({ org, members, myRole: role });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const {
    orgId,
    name,
    campus,
    councilOrLeague,
    contactEmail,
    privacy,
    primaryColor,
    secondaryColor,
    universityId,
    greekAffiliationId,
    regenerateInviteCode,
    settingsPatch,
  } = body;

  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const denied = await requirePermission(supabase, orgId, "manage_org_settings");
  if (denied) return denied;

  const { data: existing } = await supabase
    .from("organizations")
    .select("type, settings, invite_code, primary_color, secondary_color")
    .eq("id", orgId)
    .single();

  if (!existing) return NextResponse.json({ error: "Org not found" }, { status: 404 });

  const updates: Record<string, unknown> = {};
  const prevSettings = (existing.settings ?? {}) as Record<string, unknown>;
  const safePatch = chapterOwnedSettings(settingsPatch);

  if (regenerateInviteCode) {
    const refused = await refusal(supabase, orgId, "change_invite_code", "Only the owner, president or advisor can change the invite code.");
    if (refused) return refused;
    updates.invite_code = newInviteCode();
  }

  if (LIMIT_KEY in safePatch && safePatch[LIMIT_KEY] !== prevSettings[LIMIT_KEY]) {
    const refused = await refusal(supabase, orgId, "change_reimbursement_limit", "Only the owner or president can change the reimbursement limit.");
    if (refused) return refused;
  }

  if (Object.keys(safePatch).length > 0) {
    updates.settings = { ...prevSettings, ...safePatch };
  }

  const orgType = String(existing.type ?? "fraternity");
  const identityTouched =
    name !== undefined ||
    campus !== undefined ||
    councilOrLeague !== undefined ||
    contactEmail !== undefined ||
    privacy !== undefined ||
    primaryColor !== undefined ||
    secondaryColor !== undefined ||
    universityId !== undefined ||
    greekAffiliationId !== undefined;

  if (identityTouched) {
    const stored = colorsForOrgStorage({
      product: getProductId(orgType),
      greekOrg: getGreekOrgById(greekAffiliationId ?? String(prevSettings.greek_affiliation_id ?? "")),
      university: getUniversityById(universityId ?? String(prevSettings.university_id ?? "")),
      primaryColor: primaryColor ?? String(existing.primary_color ?? "#004225"),
      secondaryColor: secondaryColor ?? String(existing.secondary_color ?? "#0B1F3A"),
    });
    if (name !== undefined) updates.name = name;
    if (campus !== undefined) updates.campus = campus || null;
    if (councilOrLeague !== undefined) updates.council_or_league = councilOrLeague || null;
    if (contactEmail !== undefined) updates.contact_email = contactEmail || null;
    if (privacy !== undefined) updates.privacy = privacy;
    updates.primary_color = stored.primary_color;
    updates.secondary_color = stored.secondary_color;
    updates.settings = {
      ...prevSettings,
      ...safePatch,
      university_id: universityId !== undefined ? universityId : prevSettings.university_id ?? null,
      greek_affiliation_id:
        greekAffiliationId !== undefined ? greekAffiliationId : prevSettings.greek_affiliation_id ?? null,
    };
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No updates" }, { status: 400 });
  }

  let { data, error } = await supabase
    .from("organizations")
    .update(updates)
    .eq("id", orgId)
    .select("*, platform_plan, platform_plan_status")
    .single();

  if (isMissingPlatformPlanColumn(error)) {
    ({ data, error } = await supabase
      .from("organizations")
      .update(updates)
      .eq("id", orgId)
      .select("*")
      .single());
    if (data) data = withPlatformPlanDefaults(data as Record<string, unknown>);
  }

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ org: data });
}
