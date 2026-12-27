import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { cookies } from "next/headers";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { isPlatformAdminUser } from "@/lib/platform-admin";
import {
  IMPERSONATE_CREATED_COOKIE,
  IMPERSONATE_ORG_COOKIE,
  isPlatformImpersonationEnabled,
} from "@/lib/platform-impersonate";

/** A support session lasts one hour, then ends on its own. */
const SESSION_SECONDS = 60 * 60;

async function assertPlatformAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !isPlatformAdminUser(user)) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  if (!isPlatformImpersonationEnabled()) {
    return {
      error: NextResponse.json(
        { error: "Support access is turned off." },
        { status: 403 },
      ),
    };
  }
  return { user };
}

export async function POST(request: Request) {
  const auth = await assertPlatformAdmin();
  if ("error" in auth && auth.error) return auth.error;
  const { user } = auth;

  const { orgId } = await request.json();
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const service = await createServiceClient();
  const { data: org } = await service.from("organizations").select("id, name").eq("id", orgId).single();
  if (!org) return NextResponse.json({ error: "Organization not found" }, { status: 404 });

  // One support session at a time: end any earlier one (and anything expired)
  // before starting, so no temporary membership is left behind.
  await service.rpc("end_impersonation_sessions", { p_admin: user!.id });
  await service.rpc("end_impersonation_sessions");

  const { data: existing } = await service
    .from("org_members")
    .select("id")
    .eq("org_id", orgId)
    .eq("user_id", user!.id)
    .maybeSingle();

  let createdMembership = false;
  let membershipId: string | null = existing?.id ?? null;
  if (!existing) {
    const { data: created, error } = await service.from("org_members").insert({
      org_id: orgId,
      user_id: user!.id,
      role: "advisor",
      status: "active",
    }).select("id").single();
    if (error) return dbError(error, { where: "platform-admin.impersonate.POST" });
    createdMembership = true;
    membershipId = created.id;
  }

  const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
  const { error: sessionErr } = await service.from("platform_impersonation_sessions").insert({
    admin_user_id: user!.id,
    org_id: orgId,
    membership_id: membershipId,
    created_membership: createdMembership,
    expires_at: expiresAt,
  });
  if (sessionErr) {
    // Without a session record the membership could never be cleaned up.
    if (createdMembership && membershipId) await service.from("org_members").delete().eq("id", membershipId);
    return NextResponse.json({ error: "Could not start a support session" }, { status: 500 });
  }

  await service.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user!.id,
    action: "platform_impersonate_start",
    resource_type: "organizations",
    resource_id: orgId,
    metadata: { created_membership: createdMembership },
  });

  const cookieStore = await cookies();
  cookieStore.set(IMPERSONATE_ORG_COOKIE, orgId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
  cookieStore.set(IMPERSONATE_CREATED_COOKIE, createdMembership ? "1" : "0", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_SECONDS,
  });

  return NextResponse.json({ ok: true, orgId, orgName: org.name, createdMembership, expiresAt });
}

export async function DELETE() {
  const auth = await assertPlatformAdmin();
  if ("error" in auth && auth.error) return auth.error;
  const { user } = auth;

  const cookieStore = await cookies();

  // Ends every open session of this admin from the server-side record, so
  // it works even when the cookies have already expired. The function removes
  // the temporary membership and writes the audit entry.
  const service = await createServiceClient();
  const { error } = await service.rpc("end_impersonation_sessions", { p_admin: user!.id });
  if (error) return NextResponse.json({ error: "Could not end the support session." }, { status: 500 });

  cookieStore.delete(IMPERSONATE_ORG_COOKIE);
  cookieStore.delete(IMPERSONATE_CREATED_COOKIE);

  return NextResponse.json({ ok: true });
}
