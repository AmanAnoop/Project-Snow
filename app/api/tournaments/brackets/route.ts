import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/api/errors";
import { buildBracket, type BracketType } from "@/lib/tournament-bracket";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("orgId");
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const { data, error } = await supabase
    .from("tournament_brackets")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ brackets: data ?? [] });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, eventId, title, teams, bracketType } = await request.json();
  if (!orgId || !title || !teams?.length) {
    return NextResponse.json({ error: "orgId, title, and teams required" }, { status: 400 });
  }

  // Results are told apart by name, so each name must be one team's.
  const list = (teams as unknown[]).map((t) => String(t).trim()).filter(Boolean);
  if (list.length < 2 || new Set(list).size !== list.length || list.some((t) => t === "TBD" || t === "BYE")) {
    return NextResponse.json({ error: "Give at least two teams, each with its own name. TBD and BYE can't be used." }, { status: 400 });
  }

  const type = (bracketType ?? "single_elimination") as BracketType;
  const rounds = buildBracket(type, list);

  const { data, error } = await supabase.from("tournament_brackets").insert({
    org_id: orgId,
    event_id: eventId || null,
    title,
    bracket_data: { type, teams: list, rounds },
    status: "active",
  }).select().single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ bracket: data });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, rounds, status } = await request.json();
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const updates: Record<string, unknown> = {};
  if (rounds) {
    // Without the saved bracket, writing would drop its type and teams.
    const { data: existing, error: readError } = await supabase.from("tournament_brackets").select("bracket_data").eq("id", id).maybeSingle();
    if (readError) return dbError(readError, { where: "tournaments.brackets.read", fallback: "Couldn't save that. Try again." });
    if (!existing) return NextResponse.json({ error: "We couldn't find that bracket." }, { status: 404 });
    updates.bracket_data = { ...(existing.bracket_data as object ?? {}), rounds };
  }
  if (status) updates.status = status;

  // The database can refuse a write by changing no row, so ask for the row back.
  const { data: saved, error } = await supabase.from("tournament_brackets").update(updates).eq("id", id).select("id").maybeSingle();
  if (error) return dbError(error, { where: "tournaments.brackets.PATCH", fallback: "Couldn't save that. Try again." });
  if (!saved) return NextResponse.json({ error: "You don't have permission to change this bracket." }, { status: 403 });
  return NextResponse.json({ success: true });
}
