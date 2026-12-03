import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { can } from "@/lib/permissions";
import { getMemberRole } from "@/lib/api-org-role";

type VoteRow = {
  id: string;
  org_id: string;
  votes: Record<string, string> | null;
  [key: string]: unknown;
};

/**
 * Ballots are secret. The caller sees their own choice under their user id;
 * everyone else's appears under an anonymous key, so tallies still add up
 * without revealing who voted for what.
 */
function redactBallots(vote: VoteRow, userId: string) {
  const ballots = vote.votes ?? {};
  const redacted: Record<string, string> = {};
  let n = 0;
  for (const [voter, choice] of Object.entries(ballots)) {
    if (voter === userId) redacted[userId] = choice;
    else redacted[`voter-${++n}`] = choice;
  }
  return { ...vote, votes: redacted };
}

async function activeRole(userId: string, orgId: string) {
  const service = await createServiceClient();
  const { data } = await service
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .not("status", "in", "(removed,pending_invite)")
    .maybeSingle();
  return { service, role: (data?.role ?? null) as Awaited<ReturnType<typeof getMemberRole>> };
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { service, role } = await activeRole(user.id, orgId);
  if (!role) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { data, error } = await service
    .from("governance_votes")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json((data ?? []).map((v) => redactBallots(v as VoteRow, user.id)));
}

const createSchema = z.object({
  orgId: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
  options: z.union([z.array(z.string()), z.string()]).optional(),
  voterGroup: z.string().max(50).optional().nullable(),
  deadline: z.string().datetime({ offset: true }).optional().nullable(),
});

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const { voteId, option, action } = body as { voteId?: string; option?: string; action?: string };

  // ── Create (officers) ──
  if (!voteId) {
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
    }
    const { orgId, title, options: optionsInput, voterGroup, deadline } = parsed.data;
    const { service, role } = await activeRole(user.id, orgId);
    if (!role || !can(role, "manage_org_settings")) {
      return NextResponse.json({ error: "Only officers can create a vote" }, { status: 403 });
    }
    const raw = Array.isArray(optionsInput) ? optionsInput : String(optionsInput ?? "Yes, No, Abstain").split(",");
    const opts = [...new Set(raw.map((s) => String(s).trim()).filter(Boolean))].slice(0, 20);
    const { data, error } = await service
      .from("governance_votes")
      .insert({
        org_id: orgId,
        title,
        description: null,
        status: "open",
        options: opts.length >= 2 ? opts : ["Yes", "No"],
        votes: {},
        voter_group: voterGroup || "all_members",
        deadline: deadline || null,
      })
      .select()
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(redactBallots(data as VoteRow, user.id), { status: 201 });
  }

  const lookup = await createServiceClient();
  const { data: vote } = await lookup.from("governance_votes").select("id, org_id").eq("id", voteId).maybeSingle();
  if (!vote) return NextResponse.json({ error: "Vote not found" }, { status: 404 });

  const { service, role } = await activeRole(user.id, String(vote.org_id));
  if (!role) return NextResponse.json({ error: "Vote not found" }, { status: 404 });

  // ── Close (officers) ──
  if (action === "close") {
    if (!can(role, "manage_org_settings")) {
      return NextResponse.json({ error: "Only officers can close a vote" }, { status: 403 });
    }
    const { data, error } = await service
      .from("governance_votes")
      .update({ status: "closed" })
      .eq("id", voteId)
      .select()
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(redactBallots(data as VoteRow, user.id));
  }

  // ── Cast a ballot (any member) ──
  if (!option) return NextResponse.json({ error: "option required" }, { status: 400 });

  // Runs as the signed-in user: the function records only their own choice.
  const { error: castErr } = await supabase.rpc("cast_governance_ballot", {
    p_vote_id: voteId,
    p_option: String(option),
  });
  if (castErr && (castErr.code === "PGRST202" || castErr.code === "42883")) {
    // Migration 066 is not applied yet: record the ballot the old way so
    // voting keeps working, with the same checks done here.
    const { data: current } = await service.from("governance_votes").select("*").eq("id", voteId).single();
    const options = (current?.options as string[] | null) ?? [];
    if (!current || current.status !== "open" || (current.deadline && new Date(String(current.deadline)) < new Date())) {
      return NextResponse.json({ error: "Voting is closed" }, { status: 400 });
    }
    if (!options.includes(String(option))) return NextResponse.json({ error: "Invalid option" }, { status: 400 });
    const ballots = { ...((current.votes as Record<string, string> | null) ?? {}), [user.id]: String(option) };
    const { data: saved, error: saveErr } = await service
      .from("governance_votes").update({ votes: ballots }).eq("id", voteId).select().single();
    if (saveErr) return NextResponse.json({ error: saveErr.message }, { status: 500 });
    return NextResponse.json(redactBallots(saved as VoteRow, user.id));
  }
  if (castErr) {
    const message =
      castErr.code === "P0001" ? "Voting is closed"
      : castErr.code === "22023" ? "Invalid option"
      : castErr.code === "P0002" ? "Vote not found"
      : castErr.message;
    return NextResponse.json({ error: message }, { status: castErr.code === "P0002" ? 404 : 400 });
  }

  const { data } = await service.from("governance_votes").select("*").eq("id", voteId).single();
  return NextResponse.json(redactBallots(data as VoteRow, user.id));
}
