import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import { getProductId } from "@/lib/org-product";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, electionId, memberId, displayName, statement } = await request.json();

  const { data: m } = await supabase
    .from("org_members")
    .select("organizations(type)")
    .eq("user_id", user.id)
    .eq("org_id", orgId)
    .not("status", "in", "(removed,pending_invite,suspended)")
    .single();

  if (getProductId(String(((m?.organizations as unknown) as Record<string, unknown>)?.type ?? "")) !== "club") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const denied = await requirePermission(supabase, orgId, "edit_roster");
  if (denied) return denied;

  const { data, error } = await supabase
    .from("club_election_candidates")
    .insert({
      org_id: orgId,
      election_id: electionId,
      member_id: memberId || null,
      display_name: displayName,
      statement: statement || null,
    })
    .select()
    .single();

  if (error) return dbError(error, { where: "club.elections.candidates.POST" });
  return NextResponse.json(data);
}
