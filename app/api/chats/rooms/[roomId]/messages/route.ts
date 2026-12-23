import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { canManageChats, canPostInRoom, ensureRoomMember } from "@/lib/chat-access";
import { getOrgRole } from "@/lib/point-access";
import { createNotification, notify } from "@/lib/notifications";

const CHAT_PAGE_SIZE = 100;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  const q = new URL(request.url).searchParams.get("q")?.trim().toLowerCase();
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  if (!(await ensureRoomMember(supabase, roomId, user.id))) {
    return NextResponse.json({ error: "You are no longer in this chat.", code: "not_member" }, { status: 403 });
  }

  // Newest page first, then flipped to reading order. Loading the oldest
  // 1000 meant a busy room stopped showing anything new.
  const search = new URL(request.url).searchParams;
  const before = search.get("before");
  const limit = Math.min(Math.max(Number(search.get("limit")) || CHAT_PAGE_SIZE, 1), 200);

  let query = supabase
    .from("chat_messages")
    .select("*")
    .eq("room_id", roomId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (before && !Number.isNaN(Date.parse(before))) query = query.lt("created_at", before);
  if (q) query = query.ilike("body", `%${q.replace(/[%_\\]/g, "\\$&")}%`);

  const { data: page, error } = await query;

  if (error) return NextResponse.json({ error: "Messages could not be loaded. Try again." }, { status: 500 });

  const messages = (page ?? []).slice().reverse();

  const ids = (messages ?? []).map((m) => m.id);
  const [{ data: reactions }, { data: reads }] = await Promise.all([
    ids.length
      ? supabase.from("chat_message_reactions").select("message_id, user_id, emoji").in("message_id", ids)
      : Promise.resolve({ data: [] }),
    ids.length
      ? supabase.from("chat_message_reads").select("message_id, user_id, read_at").in("message_id", ids)
      : Promise.resolve({ data: [] }),
  ]);

  const reactionMap = new Map<string, Array<{ emoji: string; user_id: string }>>();
  for (const r of reactions ?? []) {
    const list = reactionMap.get(r.message_id) ?? [];
    list.push({ emoji: r.emoji, user_id: r.user_id });
    reactionMap.set(r.message_id, list);
  }

  const readMap = new Map<string, string[]>();
  for (const r of reads ?? []) {
    const list = readMap.get(r.message_id) ?? [];
    list.push(r.user_id);
    readMap.set(r.message_id, list);
  }

  const result = (messages ?? []).map((m) => ({
    ...m,
    reactions: reactionMap.get(m.id) ?? [],
    read_by: readMap.get(m.id) ?? [],
  }));

  await supabase
    .from("chat_room_members")
    .update({ last_read_at: new Date().toISOString() })
    .eq("room_id", roomId)
    .eq("user_id", user.id);

  return NextResponse.json(result);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, body, parentId } = await request.json();
  if (!orgId || !body?.trim()) {
    return NextResponse.json({ error: "orgId and body required" }, { status: 400 });
  }

  const { data: room } = await supabase
    .from("chat_rooms")
    .select("announcements_only, layout, name")
    .eq("id", roomId)
    .eq("org_id", orgId)
    .single();

  if (!room) return NextResponse.json({ error: "Chat not found" }, { status: 404 });

  const role = await getOrgRole(supabase, orgId, user.id);
  if (!(await ensureRoomMember(supabase, roomId, user.id))) {
    return NextResponse.json({ error: "You are no longer in this chat.", code: "not_member" }, { status: 403 });
  }

  const isReply = Boolean(parentId);
  if (!canPostInRoom({ role, announcementsOnly: room.announcements_only, isReply })) {
    return NextResponse.json({
      error: "Only officers can post in this chat right now. You can still reply to threads.",
    }, { status: 403 });
  }

  // The sender's name is looked up here, never taken from the browser.
  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();

  const { data, error } = await supabase
    .from("chat_messages")
    .insert({
      room_id: roomId,
      org_id: orgId,
      sender_id: user.id,
      sender_name: profile?.full_name ?? "Member",
      body: body.trim(),
      parent_id: parentId || null,
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: "Your message could not be sent. Try again." }, { status: 500 });

  await supabase.from("chat_rooms").update({ updated_at: new Date().toISOString() }).eq("id", roomId);

  if (parentId) {
    const { data: parent } = await supabase
      .from("chat_messages")
      .select("sender_id")
      .eq("id", parentId)
      .maybeSingle();
    if (parent?.sender_id && parent.sender_id !== user.id) {
      await createNotification(supabase, {
        userId: parent.sender_id,
        orgId,
        type: "chat_reply",
        title: `Reply in ${room.name}`,
        body: body.trim().slice(0, 120),
        link: `/chats/${roomId}`,
      });
    }
  } else if (room.announcements_only) {
    const { data: members } = await supabase
      .from("chat_room_members")
      .select("user_id")
      .eq("room_id", roomId)
      .neq("user_id", user.id);

    // One call for the whole room, not one per member.
    await notify({
      orgId,
      to: { userIds: (members ?? []).map((m) => String(m.user_id)) },
      type: "chat_announcement",
      title: room.name,
      body: body.trim().slice(0, 120),
      link: `/chats/${roomId}`,
      dedupeKey: `chat:${data.id}`,
    });
  }

  return NextResponse.json(data, { status: 201 });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, clearAll } = await request.json();
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const role = await getOrgRole(supabase, orgId, user.id);
  if (!canManageChats(role)) {
    return NextResponse.json({ error: "Only officers can clear a chat." }, { status: 403 });
  }

  if (clearAll) {
    // Hides every message and logs who did it (migration 122). Nothing is deleted.
    const { data: hidden, error } = await supabase.rpc("hide_chat_room_messages", { p_room_id: roomId });
    if (error) {
      return NextResponse.json({
        error: error.code === "42501" ? "Only officers can clear a chat." : "The chat could not be cleared. Try again.",
      }, { status: error.code === "42501" ? 403 : 500 });
    }
    return NextResponse.json({ cleared: true, hidden: Number(hidden ?? 0) });
  }

  return NextResponse.json({ error: "clearAll required" }, { status: 400 });
}
