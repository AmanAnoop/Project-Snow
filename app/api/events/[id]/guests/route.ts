import { NextResponse } from "next/server";
import { z } from "zod";
import { fastEventsOn } from "@/app/api/events/fast-event";
import { requireAnyPermission } from "@/app/api/events/permission-check";
import { createClient, createServiceClient } from "@/lib/supabase/server";

const ID = z.string().uuid();

type Loaded =
  | { response: NextResponse }
  | { supabase: Awaited<ReturnType<typeof createClient>>; event: { id: string; org_id: string; guest_link_replies: boolean }; on: boolean };

/** The event, read with the person's own access. */
async function loadEvent(id: string): Promise<Loaded> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!ID.safeParse(id).success) return { response: NextResponse.json({ error: "Event not found" }, { status: 404 }) };
  const { data: event, error } = await supabase.from("events").select("id, org_id, guest_link_replies").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!event) return { response: NextResponse.json({ error: "Event not found" }, { status: 404 }) };
  const denied = await requireAnyPermission(supabase, String(event.org_id), ["manage_events"]);
  if (denied) return { response: denied };
  const on = await fastEventsOn(await createServiceClient(), String(event.org_id));
  return { supabase, event: event as { id: string; org_id: string; guest_link_replies: boolean }, on };
}

/** Officers who manage events: whether link replies are on, and the replies. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const loaded = await loadEvent((await params).id);
  if ("response" in loaded) return loaded.response;
  const { supabase, event, on } = loaded;
  if (!on) return NextResponse.json({ enabled: false });
  const { data, error } = await supabase.from("event_guest_replies")
    .select("id, name, status, let_in, created_at")
    .eq("event_id", event.id)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return NextResponse.json({ enabled: true, open: Boolean(event.guest_link_replies), replies: data ?? [] });
}

const change = z.union([
  z.object({ open: z.boolean() }),
  z.object({ replyId: ID, letIn: z.boolean() }),
]);

/** Turn link replies on or off for this event, or let a guest in. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const loaded = await loadEvent((await params).id);
  if ("response" in loaded) return loaded.response;
  const { supabase, event, on } = loaded;
  if (!on) return NextResponse.json({ error: "This feature is not enabled for your organization" }, { status: 403 });
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the change and try again." }, { status: 400 });

  if ("open" in parsed.data) {
    const { data, error } = await supabase.from("events").update({ guest_link_replies: parsed.data.open })
      .eq("id", event.id).select("guest_link_replies").maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: "You don't have permission to do this." }, { status: 403 });
    return NextResponse.json({ open: Boolean(data.guest_link_replies) });
  }
  const { data, error } = await supabase.from("event_guest_replies").update({ let_in: parsed.data.letIn })
    .eq("id", parsed.data.replyId).eq("event_id", event.id).select("id, let_in").maybeSingle();
  if (error) throw error;
  if (!data) return NextResponse.json({ error: "That reply isn't here anymore." }, { status: 404 });
  return NextResponse.json({ id: data.id, letIn: data.let_in });
}
