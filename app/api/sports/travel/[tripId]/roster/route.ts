import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import { getProductId } from "@/lib/org-product";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tripId: string }> },
) {
  const { tripId } = await params;
  const { orgId, memberId, action, hotelAssignment, carpoolAssignment, isDriver, confirmed } = await request.json();

  if (!orgId || !memberId || !action) {
    return NextResponse.json({ error: "orgId, memberId, action required" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: m } = await supabase
    .from("org_members")
    .select("organizations(type)")
    .eq("user_id", user.id)
    .eq("org_id", orgId)
    .single();

  const orgType = String(((m?.organizations as unknown) as Record<string, unknown>)?.type ?? "");
  if (getProductId(orgType) !== "sports") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const denied = await requirePermission(supabase, orgId, "manage_travel");
  if (denied) return denied;

  if (action === "remove") {
    const { error } = await supabase.from("sports_travel_roster").delete().eq("trip_id", tripId).eq("member_id", memberId);
    if (error) return dbError(error, { where: "sports.travel.roster.remove" });
    return NextResponse.json({ ok: true });
  }

  if (action === "add") {
    const { data, error } = await supabase
      .from("sports_travel_roster")
      .upsert({
        trip_id: tripId,
        member_id: memberId,
        confirmed: false,
      }, { onConflict: "trip_id,member_id" })
      .select()
      .single();
    if (error) return dbError(error, { where: "sports.travel.roster.add" });
    return NextResponse.json(data);
  }

  const { data, error } = await supabase
    .from("sports_travel_roster")
    .update({
      ...(hotelAssignment !== undefined ? { hotel_assignment: hotelAssignment } : {}),
      ...(carpoolAssignment !== undefined ? { carpool_assignment: carpoolAssignment } : {}),
      ...(isDriver !== undefined ? { is_driver: isDriver } : {}),
      ...(confirmed !== undefined ? { confirmed: confirmed } : {}),
    })
    .eq("trip_id", tripId)
    .eq("member_id", memberId)
    .select()
    .single();

  // Confirming needs a travel authorization and an emergency contact. The database checks both (migration 329) and says which is missing.
  if (error) return dbError(error, { where: "sports.travel.roster.update", fallback: "The roster wasn't saved. Try again." });
  return NextResponse.json(data);
}
