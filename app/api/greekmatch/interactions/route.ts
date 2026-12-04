import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadActiveMembershipServer } from "@/lib/active-org-membership-server";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { targetUserId, action, reportReason } = await request.json();
  if (!targetUserId || !action) {
    return NextResponse.json({ error: "targetUserId and action required" }, { status: 400 });
  }
  if (!["like","super_like","pass","block","report"].includes(action)) {
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  }

  // Upsert interaction
  const { error: interactionError } = await supabase
    .from("greekmatch_interactions")
    .upsert({ actor_id: user.id, target_id: targetUserId, action }, { onConflict: "actor_id,target_id" });

  if (interactionError) return NextResponse.json({ error: interactionError.message }, { status: 500 });

  let isMatch = false;

  if (action === "like" || action === "super_like") {
    // The database creates the match when both people have liked each
    // other (migration 071); here we only read whether that happened.
    const [a, b] = [user.id, targetUserId].sort();
    const { data: match } = await supabase
      .from("greekmatch_matches")
      .select("id")
      .eq("user_a_id", a)
      .eq("user_b_id", b)
      .maybeSingle();
    isMatch = Boolean(match);
  }

  if (action === "block") {
    await supabase.from("greekmatch_blocks").upsert(
      { blocker_id: user.id, blocked_id: targetUserId },
      { onConflict: "blocker_id,blocked_id" },
    );
  }

  if (action === "report") {
    const membership = await loadActiveMembershipServer(user.id);

    if (membership?.orgId) {
      await supabase.from("audit_logs").insert({
        org_id: membership.orgId,
        actor_id: user.id,
        action: "greekmatch_report",
        resource_type: "greekmatch_profiles",
        resource_id: targetUserId,
        metadata: { reason: reportReason ?? "unspecified", status: "open" },
      });
    }
  }

  return NextResponse.json({ success: true, isMatch });
}
