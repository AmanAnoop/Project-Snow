import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import { getProductId } from "@/lib/org-product";

export async function GET(request: Request) {
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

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

  const { data: elections, error } = await supabase
    .from("club_elections")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) return dbError(error, { where: "club.elections.GET" });

  const ids = (elections ?? []).map((e) => e.id);
  const [candidatesRes, resultsRes, mineRes, statesRes] = await Promise.all([
    ids.length
      ? supabase.from("club_election_candidates").select("*").in("election_id", ids)
      : Promise.resolve({ data: [], error: null }),
    // Counts come back for closed elections only.
    supabase.rpc("club_election_results", { p_org_id: orgId }),
    supabase.rpc("my_club_votes", { p_org_id: orgId }),
    supabase.rpc("club_election_states", { p_org_id: orgId }),
  ]);
  const failed = candidatesRes.error ?? resultsRes.error ?? mineRes.error ?? statesRes.error;
  if (failed) return dbError(failed, { where: "club.elections.list", fallback: "Couldn't load elections. Try again." });

  const candidates = (candidatesRes.data ?? []) as Array<{ id: string; election_id: string } & Record<string, unknown>>;
  const votes = new Map(((resultsRes.data ?? []) as Array<{ candidate_id: string; votes: number }>)
    .map((row) => [row.candidate_id, Number(row.votes)]));
  const mine = new Map(((mineRes.data ?? []) as Array<{ election_id: string; candidate_id: string }>)
    .map((row) => [row.election_id, row.candidate_id]));
  // Whether it is open right now, from its times as well as its status.
  const states = new Map(((statesRes.data ?? []) as Array<{ election_id: string; state: string }>)
    .map((row) => [row.election_id, row.state]));

  return NextResponse.json({
    elections: (elections ?? []).map((e) => ({
      ...e,
      state: states.get(e.id) ?? "closed",
      candidates: candidates
        .filter((c) => c.election_id === e.id)
        .map((c) => ({ ...c, votes: votes.get(c.id) ?? null })),
      myVoteCandidateId: mine.get(e.id) ?? null,
    })),
  });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { orgId, title, position, description, status } = body;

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
  const denied = await requirePermission(supabase, orgId, "manage_org_settings");
  if (denied) return denied;

  const { data, error } = await supabase
    .from("club_elections")
    .insert({
      org_id: orgId,
      title,
      position,
      description: description || null,
      status: status ?? "open",
      opens_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (error) return dbError(error, { where: "club.elections.POST" });
  return NextResponse.json(data);
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, id, status } = await request.json();
  if (!orgId || !id || !status) {
    return NextResponse.json({ error: "orgId, id, and status required" }, { status: 400 });
  }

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
  const denied = await requirePermission(supabase, orgId, "manage_org_settings");
  if (denied) return denied;

  const updates: Record<string, unknown> = { status };
  if (status === "closed") updates.closes_at = new Date().toISOString();
  if (status === "open") updates.opens_at = new Date().toISOString();

  const { data, error } = await supabase
    .from("club_elections")
    .update(updates)
    .eq("id", id)
    .eq("org_id", orgId)
    .select()
    .single();

  if (error) return dbError(error, { where: "club.elections.PATCH" });
  return NextResponse.json(data);
}
