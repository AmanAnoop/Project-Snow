import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { canManageChats } from "@/lib/chat-access";
import { getOrgRole } from "@/lib/point-access";

/**
 * Deleting: only the sender deletes their own message. An officer hides
 * someone else's message instead (PATCH { hidden: true }); the words are kept
 * and the officer's name is recorded. The database enforces both.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ messageId: string }> },
) {
  const { messageId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Your session has ended. Sign in again." }, { status: 401 });

  const { data: msg } = await supabase
    .from("chat_messages")
    .select("id, org_id, sender_id")
    .eq("id", messageId)
    .maybeSingle();

  if (!msg) return NextResponse.json({ error: "We couldn't find that message." }, { status: 404 });

  if (msg.sender_id !== user.id) {
    const role = await getOrgRole(supabase, msg.org_id, user.id);
    if (!canManageChats(role)) {
      return NextResponse.json({ error: "You can only delete your own messages." }, { status: 403 });
    }
    // Officers hide; they never delete someone else's words.
    const { data: hidden, error } = await supabase
      .from("chat_messages")
      .update({ hidden_at: new Date().toISOString() })
      .eq("id", messageId)
      .select("id");
    if (error || !hidden?.length) {
      return NextResponse.json({ error: "The message could not be hidden. Try again." }, { status: error ? 500 : 403 });
    }
    return NextResponse.json({ hidden: true });
  }

  const { data: deleted, error } = await supabase.from("chat_messages").delete().eq("id", messageId).select("id");
  if (error) return NextResponse.json({ error: "The message could not be deleted. Try again." }, { status: 500 });
  if (!deleted?.length) {
    return NextResponse.json({ error: "This message can't be deleted. An officer may have hidden it." }, { status: 403 });
  }
  return NextResponse.json({ deleted: true });
}

const MAX_BODY = 4000;

/**
 * markRead     anyone in the room
 * body         the sender only; the message is marked as edited
 * hidden       officers only (hide or show again)
 * isPinned     officers, or the sender
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ messageId: string }> },
) {
  const { messageId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Your session has ended. Sign in again." }, { status: 401 });

  const input = (await request.json().catch(() => ({}))) as {
    isPinned?: boolean; markRead?: boolean; body?: string; hidden?: boolean;
  };

  if (input.markRead) {
    const { data: msg } = await supabase
      .from("chat_messages")
      .select("room_id")
      .eq("id", messageId)
      .maybeSingle();
    if (!msg) return NextResponse.json({ error: "We couldn't find that message." }, { status: 404 });

    const { error } = await supabase.from("chat_message_reads").upsert(
      { message_id: messageId, user_id: user.id, read_at: new Date().toISOString() },
      { onConflict: "message_id,user_id" },
    );
    if (error) return NextResponse.json({ error: "Could not mark the message as read." }, { status: 500 });
    return NextResponse.json({ read: true });
  }

  const { data: msg } = await supabase
    .from("chat_messages")
    .select("org_id, sender_id, hidden_at")
    .eq("id", messageId)
    .maybeSingle();
  if (!msg) return NextResponse.json({ error: "We couldn't find that message." }, { status: 404 });

  const isSender = msg.sender_id === user.id;
  const role = await getOrgRole(supabase, msg.org_id, user.id);
  const isModerator = canManageChats(role);
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };

  if (typeof input.body === "string") {
    if (!isSender) return NextResponse.json({ error: "Only the person who sent a message can change it." }, { status: 403 });
    if (msg.hidden_at) return NextResponse.json({ error: "A hidden message cannot be changed." }, { status: 403 });
    const text = input.body.trim();
    if (!text) return NextResponse.json({ error: "A message cannot be empty." }, { status: 400 });
    if (text.length > MAX_BODY) return NextResponse.json({ error: "That message is too long." }, { status: 400 });
    update.body = text;
  }
  if (typeof input.hidden === "boolean") {
    if (!isModerator) return NextResponse.json({ error: "Only officers can hide messages." }, { status: 403 });
    update.hidden_at = input.hidden ? new Date().toISOString() : null;
  }
  if (typeof input.isPinned === "boolean") {
    if (!isModerator && !isSender) return NextResponse.json({ error: "You can't pin this message." }, { status: 403 });
    update.is_pinned = input.isPinned;
  }
  if (Object.keys(update).length === 1) {
    return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("chat_messages")
    .update(update)
    .eq("id", messageId)
    .select()
    .maybeSingle();

  if (error) {
    return NextResponse.json({
      error: error.code === "42501" ? "You can't change this message." : "The change could not be saved. Try again.",
    }, { status: error.code === "42501" ? 403 : 500 });
  }
  if (!data) return NextResponse.json({ error: "That change could not be saved. You may no longer be in this chat." }, { status: 403 });
  return NextResponse.json(data);
}
