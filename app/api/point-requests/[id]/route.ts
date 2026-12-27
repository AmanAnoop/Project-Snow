import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { canManagePoints, getOrgRole } from "@/lib/point-access";
import { createNotification } from "@/lib/notifications";
import { dbError } from "@/lib/api/errors";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, action, denialReason } = await request.json();
  if (!orgId || !action) {
    return NextResponse.json({ error: "orgId and action required" }, { status: 400 });
  }

  const role = await getOrgRole(supabase, orgId, user.id);
  if (!canManagePoints(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: reqRow } = await supabase
    .from("point_requests")
    .select("*, member_profiles(user_id, full_name)")
    .eq("id", id)
    .eq("org_id", orgId)
    .single();

  if (!reqRow) return NextResponse.json({ error: "Request not found" }, { status: 404 });

  const approve = action === "approve";
  if (!approve && action !== "deny") return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  const reason = String(denialReason ?? "").trim();
  if (!approve && !reason) {
    return NextResponse.json({ error: "Please include a reason when denying a request" }, { status: 400 });
  }

  // The database locks the request and saves the award and the decision together.
  const { data: decided, error } = await supabase.rpc("decide_point_request", {
    p_org_id: orgId,
    p_request_id: id,
    p_approve: approve,
    p_reason: approve ? null : reason,
  });
  if (error?.code === "P0002") return NextResponse.json({ error: "Request not found" }, { status: 404 });
  if (error?.code === "42501") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (error) return dbError(error, { where: "point-requests.decide", fallback: "Couldn't save that decision. Try again." });
  if (decided.outcome === "already_reviewed") {
    return NextResponse.json({ error: "This request was already reviewed" }, { status: 409 });
  }

  const memberUserId = (reqRow.member_profiles as { user_id?: string } | null)?.user_id;
  const memberName = (reqRow.member_profiles as { full_name?: string } | null)?.full_name ?? "Member";

  // Only the call that made the decision gets here, so the member hears once.
  if (memberUserId) {
    await createNotification(supabase, {
      userId: memberUserId,
      orgId,
      type: approve ? "points_approved" : "points_denied",
      title: approve ? "Points approved!" : "Point request update",
      body: approve ? `+${reqRow.points_requested} points for ${memberName}` : reason,
      link: "/attendance-points",
    });
  }

  return NextResponse.json(approve ? { request: decided.request, entry: decided.entry } : decided.request);
}
