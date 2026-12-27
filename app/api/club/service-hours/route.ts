import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import { getProductId } from "@/lib/org-product";

async function assertClubMember(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, orgId: string) {
  const { data: m } = await supabase
    .from("org_members")
    .select("organizations(type)")
    .eq("user_id", userId)
    .eq("org_id", orgId)
    .not("status", "in", "(removed,pending_invite,suspended)")
    .maybeSingle();

  const orgType = String(((m?.organizations as unknown) as Record<string, unknown>)?.type ?? "");
  return Boolean(m) && getProductId(orgType) === "club";
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  if (!(await assertClubMember(supabase, user.id, orgId))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data, error } = await supabase
    .from("club_service_hours")
    .select("*, member_profiles(full_name)")
    .eq("org_id", orgId)
    .order("event_date", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data ?? []);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const {
    orgId, memberId, memberName, hours, activity, eventDate,
    organizationServed, serviceType, activityNotes,
  } = await request.json();

  const orgServed = String(organizationServed ?? "").trim();
  const type = String(serviceType ?? "").trim();
  const notes = String(activityNotes ?? "").trim();
  const activityText =
    String(activity ?? "").trim()
    || [orgServed, type, notes].filter(Boolean).join(" — ");

  if (!orgId || !hours || !activityText) {
    return NextResponse.json({ error: "orgId, hours, and organization served required" }, { status: 400 });
  }
  if (!orgServed) {
    return NextResponse.json({ error: "organizationServed required" }, { status: 400 });
  }

  if (!(await assertClubMember(supabase, user.id, orgId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  // Someone who keeps the roster logs hours already verified. A failed check is not a no.
  const keepsRoster = await requirePermission(supabase, String(orgId), "edit_roster");
  if (keepsRoster?.status === 503) return keepsRoster;

  const row: Record<string, unknown> = {
    org_id: orgId,
    member_id: memberId || null,
    member_name: memberName || null,
    hours: Number(hours),
    activity: activityText,
    event_date: eventDate || null,
    verified: keepsRoster === null,
    organization_served: orgServed,
    service_type: type || null,
  };

  let { data, error } = await supabase.from("club_service_hours").insert(row).select().single();

  if (error?.message?.includes("organization_served")) {
    const fallback = { ...row };
    delete fallback.organization_served;
    delete fallback.service_type;
    ({ data, error } = await supabase.from("club_service_hours").insert(fallback).select().single());
  }

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, orgId, verified } = await request.json();
  if (!id || !orgId) return NextResponse.json({ error: "id and orgId required" }, { status: 400 });

  if (!(await assertClubMember(supabase, user.id, orgId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const denied = await requirePermission(supabase, String(orgId), "edit_roster");
  if (denied) return denied;

  const { data, error } = await supabase
    .from("club_service_hours")
    .update({ verified: Boolean(verified) })
    .eq("id", id)
    .eq("org_id", orgId)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}
