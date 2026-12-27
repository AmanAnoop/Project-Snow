import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import { getProductId } from "@/lib/org-product";
import { dbError, logError } from "@/lib/api/errors";
import { notify } from "@/lib/notifications";
import { sendOneEmail } from "@/lib/email";
import { escapeHtml } from "@/lib/invite-links";
import { APPLICANT_DECISIONS, applicantEmail, applicantEmailsOn } from "@/lib/club-applicant-email";

/** An alert that can't be sent never undoes the saved application. */
async function tellOfficers(orgId: string, addedBy: string) {
  try {
    await notify({
      orgId,
      to: { permission: "edit_roster" },
      excludeUserIds: [addedBy],
      type: "general",
      title: "New membership application",
      link: "/club/membership",
    });
  } catch (e) {
    logError("club.membership.notify", e);
  }
}

/** By email: an applicant has no account here yet. */
async function tellApplicant(to: unknown, club: string, status: string): Promise<boolean> {
  if (typeof to !== "string" || !to.includes("@")) return false;
  const { subject, text } = applicantEmail(club, status);
  return (await sendOneEmail(to, subject, `<p style="font-family:sans-serif;font-size:14px;">${escapeHtml(text)}</p>`)).ok;
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data: m } = await supabase
    .from("org_members")
    .select("organizations(type)")
    .eq("user_id", user.id)
    .eq("org_id", orgId)
    .not("status", "in", "(removed,pending_invite,suspended)")
    .single();

  if (!m || getProductId(String(((m.organizations as unknown) as Record<string, unknown>)?.type ?? "")) !== "club") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data, error } = await supabase
    .from("club_membership_applications")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) return dbError(error, { where: "club.membership.GET" });
  return NextResponse.json(data ?? []);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { orgId, fullName, email, classYear, interests, notes } = body;
  if (!orgId || !fullName) {
    return NextResponse.json({ error: "orgId and fullName required" }, { status: 400 });
  }

  const { data: m } = await supabase
    .from("org_members")
    .select("organizations(type)")
    .eq("user_id", user.id)
    .eq("org_id", orgId)
    .not("status", "in", "(removed,pending_invite,suspended)")
    .single();

  const orgType = String(((m?.organizations as unknown) as Record<string, unknown>)?.type ?? "");
  if (getProductId(orgType) !== "club") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const denied = await requirePermission(supabase, orgId, "edit_roster");
  if (denied) return denied;

  const { data, error } = await supabase
    .from("club_membership_applications")
    .insert({
      org_id: orgId,
      full_name: fullName,
      email: email || null,
      class_year: classYear || null,
      interests: interests || null,
      notes: notes || null,
    })
    .select()
    .single();

  if (error) return dbError(error, { where: "club.membership.POST" });
  await tellOfficers(orgId, user.id);
  return NextResponse.json(data);
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, orgId, status, seen, notes } = await request.json();
  if (!id || !orgId) return NextResponse.json({ error: "id and orgId required" }, { status: 400 });

  const { data: m } = await supabase
    .from("org_members")
    .select("organizations(type, name, settings)")
    .eq("user_id", user.id)
    .eq("org_id", orgId)
    .not("status", "in", "(removed,pending_invite,suspended)")
    .single();

  const organization = ((m?.organizations as unknown) ?? {}) as { type?: string; name?: string; settings?: unknown };
  if (getProductId(String(organization.type ?? "")) !== "club") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const denied = await requirePermission(supabase, orgId, "edit_roster");
  if (denied) return denied;
  // A decision is made on what the officer was looking at. A caller that does
  // not say is taken to have seen what is stored now.
  let was: unknown = seen;
  if (status && !was) {
    const { data: stored, error: readError } = await supabase
      .from("club_membership_applications")
      .select("status")
      .eq("id", id)
      .eq("org_id", orgId)
      .maybeSingle();
    if (readError) return dbError(readError, { where: "club.membership.PATCH.read" });
    if (!stored) return NextResponse.json({ error: "We couldn't find that application." }, { status: 404 });
    was = stored.status;
  }

  // With a status, the row changes only if it is still what was seen, so of two
  // officers answering at once exactly one succeeds, and only that one emails.
  let update = supabase
    .from("club_membership_applications")
    .update({ status, notes, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", orgId);
  if (status) update = update.eq("status", was);
  const { data, error } = await update.select().maybeSingle();

  if (error) return dbError(error, { where: "club.membership.PATCH" });
  if (!data) {
    return NextResponse.json({ error: "Someone else changed this application. Check it and choose again." }, { status: 409 });
  }
  // Only for a chapter that has chosen to email applicants.
  const decided = Object.hasOwn(APPLICANT_DECISIONS, String(status)) && was !== status;
  if (!decided || !applicantEmailsOn(organization.settings)) return NextResponse.json(data);
  return NextResponse.json({ ...data, applicantTold: await tellApplicant(data.email, organization.name ?? "the club", String(status)) });
}
