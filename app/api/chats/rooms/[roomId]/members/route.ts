import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { canModerateChats } from "@/lib/chat-access";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ roomId: string }> },
) {
  const { roomId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { userId, timeoutUntil, addMemberIds } = await request.json();
  // The room decides the chapter; an orgId sent alongside is not trusted.
  const { data: room } = await supabase.from("chat_rooms").select("org_id").eq("id", roomId).maybeSingle();
  if (!room) return NextResponse.json({ error: "We couldn't find that chat." }, { status: 404 });
  const orgId = String(room.org_id);

  if (!(await canModerateChats(supabase, orgId))) {
    return NextResponse.json({ error: "Only officers can manage this chat's members." }, { status: 403 });
  }

  if (userId && timeoutUntil !== undefined) {
    const { error } = await supabase
      .from("chat_room_members")
      .update({
        timeout_until: timeoutUntil === null || timeoutUntil === ""
          ? null
          : new Date(timeoutUntil).toISOString(),
      })
      .eq("room_id", roomId)
      .eq("user_id", userId);

    if (error) return NextResponse.json({ error: "That could not be saved. Try again." }, { status: 500 });
    return NextResponse.json({ updated: true });
  }

  if (Array.isArray(addMemberIds) && addMemberIds.length > 0) {
    const rows = addMemberIds.map((uid: string) => ({
      room_id: roomId,
      org_id: orgId,
      user_id: uid,
    }));
    const { error } = await supabase.from("chat_room_members").upsert(rows, {
      onConflict: "room_id,user_id",
      ignoreDuplicates: true,
    });
    if (error) return NextResponse.json({ error: "That could not be saved. Try again." }, { status: 500 });
    return NextResponse.json({ added: addMemberIds.length });
  }

  return NextResponse.json({ error: "No valid update" }, { status: 400 });
}
