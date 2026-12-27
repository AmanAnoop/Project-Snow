import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { refuseIfHidden } from "@/lib/api/hidden-rows";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import { rankRushMatches, type MemberRushProfile, type RushProfile } from "@/lib/rush-matcher";

const NOT_ALL = "Not every match was updated. Try again.";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId } = await request.json();
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const denied = await requirePermission(supabase, orgId, "manage_recruitment");
  if (denied) return denied;
  const hidden = await refuseIfHidden(supabase, "pnm_leads", orgId);
  if (hidden) return hidden;

  const [{ data: pnms }, { data: members }] = await Promise.all([
    supabase.from("pnm_leads").select("id, full_name, interests, tags, major, hometown, class_year, referral_source, active_member_connection").eq("org_id", orgId),
    supabase.from("member_profiles").select("id, full_name, interests, major, hometown, class_year, role").eq("org_id", orgId).in("membership_status", ["active", "new_member"]),
  ]);

  let computed = 0;
  const memberList = (members ?? []) as MemberRushProfile[];

  const activePnms = (pnms ?? []).filter((p) => !['removed', 'declined'].includes(String((p as { status?: string }).status)));
  for (const pnm of activePnms) {
    const ranked = rankRushMatches(pnm as RushProfile, memberList, 10);
    const { error: clearError } = await supabase.from("pnm_rush_matches").delete().eq("pnm_id", pnm.id);
    if (clearError) return dbError(clearError, { where: "pnm.matches.bulk.POST", fallback: NOT_ALL });
    if (ranked.length > 0) {
      const { error } = await supabase.from("pnm_rush_matches").insert(
        ranked.map((r) => ({
          org_id: orgId,
          pnm_id: pnm.id,
          member_id: r.memberId,
          score: r.score,
          shared_interests: r.sharedInterests,
          match_reasons: r.matchReasons,
        })),
      );
      if (error) return dbError(error, { where: "pnm.matches.bulk.POST", fallback: NOT_ALL });
      computed++;
    }
  }

  return NextResponse.json({ success: true, pnmProcessed: computed });
}
