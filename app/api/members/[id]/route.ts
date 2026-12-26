import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import { MEMBER_PUBLIC_COLUMNS } from "@/lib/member-filters";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const body = await request.json();
  const { orgId, committees, fullName, phone, classYear, major, hometown, expectedUpdatedAt } = body;

  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  // Seats that hold edit_roster count, the same check the database uses.
  const denied = await requirePermission(supabase, orgId, "edit_roster");
  if (denied) return denied;

  const { data: existing } = await supabase
    .from("member_profiles")
    .select("id, org_id, updated_at")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();

  if (!existing) return NextResponse.json({ error: "Member not found" }, { status: 404 });

  const updates: Record<string, unknown> = {};
  if (committees !== undefined) {
    updates.committees = Array.isArray(committees)
      ? committees.map((c: string) => String(c).trim()).filter(Boolean)
      : [];
  }
  if (fullName !== undefined) updates.full_name = fullName;
  if (phone !== undefined) updates.phone = phone;
  if (classYear !== undefined) updates.class_year = classYear;
  if (major !== undefined) updates.major = major;
  if (hometown !== undefined) updates.hometown = hometown;

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
  }

  // Two officers editing the same person: the second save is refused instead
  // of silently replacing the first.
  let query = supabase.from("member_profiles").update(updates).eq("id", id).eq("org_id", orgId);
  if (expectedUpdatedAt) query = query.eq("updated_at", String(expectedUpdatedAt));
  const { data, error } = await query.select(MEMBER_PUBLIC_COLUMNS).maybeSingle();

  if (error) {
    console.error("[members] update failed", error.message);
    return NextResponse.json({ error: "Could not save these changes. Try again." }, { status: 500 });
  }
  if (!data) {
    // Nothing saved: either someone changed the row first, or the row rules
    // refused the change. Tell them which.
    const { data: current } = await supabase
      .from("member_profiles").select("updated_at").eq("id", id).eq("org_id", orgId).maybeSingle();
    if (expectedUpdatedAt && current && String(current.updated_at) !== String(expectedUpdatedAt)) {
      return NextResponse.json(
        { error: "Someone else changed this member while you were editing. Reload to see their changes, then try again.", code: "edit_conflict" },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: "Your changes were not saved. Check that you manage the roster." }, { status: 403 });
  }

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "member_updated",
    resource_type: "member_profiles",
    resource_id: id,
    metadata: { fields: Object.keys(updates) },
  });

  return NextResponse.json(data);
}
