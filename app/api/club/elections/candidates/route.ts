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

  // The election, and the member when one is picked, have to be this club's. The database checks it too (migration 306).
  const [election, member] = await Promise.all([
    supabase.from("club_elections").select("id").eq("id", electionId).eq("org_id", orgId).maybeSingle(),
    memberId
      ? supabase.from("member_profiles").select("id").eq("id", memberId).eq("org_id", orgId).maybeSingle()
      : Promise.resolve({ data: { id: null }, error: null }),
  ]);
  const failed = election.error ?? member.error;
  if (failed) return dbError(failed, { where: "club.elections.candidates.POST" });
  if (!election.data) return NextResponse.json({ error: "We couldn't find that election in this club." }, { status: 404 });
  if (!member.data) return NextResponse.json({ error: "We couldn't find that member in this club." }, { status: 404 });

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
