import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/api/errors";
import { getProductId } from "@/lib/org-product";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, electionId, candidateId } = await request.json();
  if (!orgId || !electionId || !candidateId) {
    return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  }

  const { data: m } = await supabase
    .from("org_members")
    .select("organizations(type)")
    .eq("user_id", user.id)
    .eq("org_id", orgId)
    .single();

  if (!m || getProductId(String(((m.organizations as unknown) as Record<string, unknown>)?.type ?? "")) !== "club") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // The database checks the voter, the election and the candidate in one step.
  const { error } = await supabase.rpc("cast_club_vote", {
    p_election_id: electionId,
    p_candidate_id: candidateId,
  });
  if (error) return dbError(error, { where: "club.elections.vote", fallback: "Your vote wasn't saved. Try again." });
  return NextResponse.json({ ok: true });
}
