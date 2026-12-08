"use client";

import { useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import { subscribeToChanges } from "@/lib/realtime";

type ChangePayload = { eventType: string; new: Record<string, unknown>; old?: Record<string, unknown> };

interface UseChatRealtimeOptions {
  roomId: string | null;
  onMessage: (payload: ChangePayload) => void;
  onReaction?: (payload: ChangePayload) => void;
}

export function useChatRealtime({ roomId, onMessage, onReaction }: UseChatRealtimeOptions) {
  // Handlers live in refs so a new callback identity does not tear the
  // channel down and resubscribe on every render.
  const onMessageRef = useRef(onMessage);
  const onReactionRef = useRef(onReaction);
  useEffect(() => {
    onMessageRef.current = onMessage;
    onReactionRef.current = onReaction;
  }, [onMessage, onReaction]);

  useEffect(() => {
    if (!roomId) return;
    const supabase = createClient();
    return subscribeToChanges(supabase, `chat-room-${roomId}`, [
      {
        event: "*",
        table: "chat_messages",
        filter: `room_id=eq.${roomId}`,
        handler: (payload) => onMessageRef.current({
          eventType: payload.eventType,
          new: payload.new as Record<string, unknown>,
          old: payload.old as Record<string, unknown> | undefined,
        }),
      },
      {
        event: "*",
        table: "chat_message_reactions",
        handler: (payload) => onReactionRef.current?.({
          eventType: payload.eventType,
          new: payload.new as Record<string, unknown>,
          old: payload.old as Record<string, unknown> | undefined,
        }),
      },
    ]);
  }, [roomId]);
}
