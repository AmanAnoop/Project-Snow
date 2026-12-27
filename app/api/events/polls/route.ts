import { NextResponse } from "next/server";
import { requireAnyPermission } from "@/app/api/events/permission-check";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { z } from "zod";
import { dbError } from "@/lib/api/errors";

const voteBody = z.object({ pollId: z.string().uuid(), optionIndex: z.number().int().min(0).max(50) });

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

  const { eventId, orgId, question, options, clientKey: sentKey } = await request.json();
  // The same for every try from one form. It becomes the poll's id, so a try sent again never makes a second poll.
  const clientKey = z.string().uuid().safeParse(sentKey).data;
  if (!eventId || !orgId || !question?.trim()) {
    return NextResponse.json({ error: "eventId, orgId, and question required" }, { status: 400 });
  }

  const denied = await requireAnyPermission(supabase, orgId, ["manage_events"]);
  if (denied) return denied;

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
    ...(clientKey ? { id: clientKey } : {}),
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

  if (error && clientKey && error.code === "23505") {
    // Read as this person, so a poll they can't see is never shown.
    const { data: made } = await supabase.from("event_polls").select("*").eq("id", clientKey).maybeSingle();
    if (made) {
      const same = made.event_id === eventId && made.question === payload.question && JSON.stringify(made.options) === JSON.stringify(opts);
      if (same) return NextResponse.json(made);
      // An earlier try was saved with other choices. Never call that a success: say what is there.
      return NextResponse.json({
        error: "This poll was already started, with other details.", already: true,
        saved: { id: made.id, eventId: made.event_id, question: made.question, options: Array.isArray(made.options) ? made.options : [] },
      }, { status: 409 });
    }
  }
  if (error) return dbError(error, { where: "events.polls.create", fallback: "The poll wasn't started. Try again." });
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
