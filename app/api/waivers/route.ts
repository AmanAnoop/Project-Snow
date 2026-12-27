import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { getMemberRole, requireAnyPermission } from "@/lib/api-org-role";
import { denyWaiverRecording } from "@/lib/waiver-access";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const denied = await requireAnyPermission(supabase, orgId, ["view_reports", "edit_roster", "manage_waivers"]);
  if (denied) return denied;

  const { data, error } = await supabase
    .from("sports_waivers")
    .select("*, member_profiles(full_name)")
    .eq("org_id", orgId);

  if (error) return dbError(error, { where: "waivers.GET" });
  return NextResponse.json(data ?? []);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, waiverType, memberId } = await request.json();
  if (!orgId || !waiverType) {
    return NextResponse.json({ error: "orgId and waiverType required" }, { status: 400 });
  }

  const role = await getMemberRole(supabase, user.id, orgId);
  if (!role) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let targetMemberId = memberId;
  if (!targetMemberId) {
    const { data: mp } = await supabase
      .from("member_profiles")
      .select("id")
      .eq("org_id", orgId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!mp) return NextResponse.json({ error: "Member profile not found" }, { status: 404 });
    targetMemberId = mp.id;
  } else {
    const isSelf = await supabase
      .from("member_profiles")
      .select("id")
      .eq("id", targetMemberId)
      .eq("org_id", orgId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!isSelf.data) {
      const denied = await denyWaiverRecording(supabase, orgId, role);
      if (denied) return denied;
      // Only the player signs. An officer records a paper copy, with its file, through /api/waivers/paper.
      return NextResponse.json({ error: "Only the player can sign this waiver. To record a paper copy, add a photo or scan of it." }, { status: 400 });
    }
  }

  const { data, error } = await supabase
    .from("sports_waivers")
    .upsert(
      {
        org_id: orgId,
        member_id: targetMemberId,
        waiver_type: waiverType,
        status: "completed",
        signed_at: new Date().toISOString(),
      },
      { onConflict: "org_id,member_id,waiver_type" },
    )
    .select()
    .single();

  if (error) return dbError(error, { where: "waivers.POST" });
  return NextResponse.json(data);
}
