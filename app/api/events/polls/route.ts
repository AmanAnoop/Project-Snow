import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { z } from "zod";
import { can, type RoleName } from "@/lib/permissions";
import { dbError } from "@/lib/api/errors";

const voteBody = z.object({ pollId: z.string().uuid(), optionIndex: z.number().int().min(0).max(50) });

async function roleForOrg(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  orgId: string,
): Promise<RoleName> {
  const { data } = await supabase
    .from("org_members")
    .select("role")
    .eq("user_id", userId)
    .eq("org_id", orgId)
    .neq("status", "removed")
    .maybeSingle();
  return String(data?.role ?? "general_member") as RoleName;
}

async function writeClient() {
  try {
    if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
      return await createServiceClient();
    }
  } catch {
    /* fall through */
  }
  return null;
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const eventId = new URL(request.url).searchParams.get("event_id");
  if (!eventId) return NextResponse.json({ error: "event_id required" }, { status: 400 });

  const { data, error } = await supabase
    .from("event_polls")
    .select("*")
    .eq("event_id", eventId)
    .order("created_at", { ascending: false });

  if (error) return dbError(error, { where: "events.polls.list", fallback: "Couldn't load the polls. Try again." });

  // The caller's own votes, so the screen can show which option they picked.
  const ids = (data ?? []).map((p) => p.id as string);
  const { data: mine } = ids.length
    ? await supabase.from("event_poll_votes").select("poll_id, option_index").eq("user_id", user.id).in("poll_id", ids)
    : { data: [] as Array<{ poll_id: string; option_index: number }> };
  const myVote = new Map((mine ?? []).map((v) => [v.poll_id, v.option_index]));
  return NextResponse.json((data ?? []).map((p) => ({ ...p, my_vote: myVote.get(p.id as string) ?? null })));
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { eventId, orgId, question, options } = await request.json();
  if (!eventId || !orgId || !question?.trim()) {
    return NextResponse.json({ error: "eventId, orgId, and question required" }, { status: 400 });
  }

  const role = await roleForOrg(supabase, user.id, orgId);
  if (!can(role, "manage_events")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // The role check was for orgId; the event must belong to that organization.
  const { data: ownedEvent } = await supabase
    .from("events")
    .select("id")
    .eq("id", eventId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!ownedEvent) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const opts = Array.isArray(options)
    ? options.map((o: string) => String(o).trim()).filter(Boolean)
    : [];
  if (opts.length < 2) {
    return NextResponse.json({ error: "At least two options required" }, { status: 400 });
  }

  const payload = {
    event_id: eventId,
    question: question.trim(),
    options: opts,
    votes: {},
  };

  const db = (await writeClient()) ?? supabase;
  const { data, error } = await db
    .from("event_polls")
    .insert(payload)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Your session has ended. Sign in again." }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = voteBody.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Choose one of the poll's options." }, { status: 400 });
  }

  // One vote per person, counted in the database (migration 151). Voting
  // again changes the vote; the counts never go up twice for one person.
  const { data, error } = await supabase.rpc("event_poll_vote", {
    p_poll_id: parsed.data.pollId,
    p_option: parsed.data.optionIndex,
  });
  if (error) return dbError(error, { where: "events.polls.vote", fallback: "Couldn't save your vote. Try again." });
  return NextResponse.json(data);
}
