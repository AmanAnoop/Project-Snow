import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import { getProductId } from "@/lib/org-product";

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
  return NextResponse.json(data);
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, orgId, status, notes } = await request.json();
  if (!id || !orgId) return NextResponse.json({ error: "id and orgId required" }, { status: 400 });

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
    .update({ status, notes, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", orgId)
    .select()
    .single();

  if (error) return dbError(error, { where: "club.membership.PATCH" });
  return NextResponse.json(data);
}
