"use client";

import { useCallback, useEffect, useRef } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { subscribeToChanges } from "@/lib/realtime";

type ChangePayload = { eventType: string; new: Record<string, unknown>; old?: Record<string, unknown> };

interface UseChatRealtimeOptions {
  roomId: string | null;
  onMessage: (payload: ChangePayload) => void;
  onReaction?: (payload: ChangePayload) => void;
  /**
   * Someone in the room says the visible messages changed (an officer hid
   * one). Members stop receiving a hidden row, so this is how their screen
   * learns. Treat it as "reload", never as data: anyone in the room could
   * send it.
   */
  onRoomChanged?: () => void;
}

export function useChatRealtime({ roomId, onMessage, onReaction, onRoomChanged }: UseChatRealtimeOptions) {
  // Handlers live in refs so a new callback identity does not tear the
  // channel down and resubscribe on every render.
  const onMessageRef = useRef(onMessage);
  const onReactionRef = useRef(onReaction);
  const onRoomChangedRef = useRef(onRoomChanged);
  const broadcastRef = useRef<RealtimeChannel | null>(null);
  useEffect(() => {
    onMessageRef.current = onMessage;
    onReactionRef.current = onReaction;
    onRoomChangedRef.current = onRoomChanged;
  }, [onMessage, onReaction, onRoomChanged]);

  useEffect(() => {
    if (!roomId) return;
    const supabase = createClient();
    const unsubscribe = subscribeToChanges(supabase, `chat-room-${roomId}`, [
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

    // A shared topic (every client in the room must join the same one).
    const channel = supabase
      .channel(`chat-room-changes-${roomId}`)
      .on("broadcast", { event: "room_changed" }, () => onRoomChangedRef.current?.())
      .subscribe();
    broadcastRef.current = channel;

    return () => {
      unsubscribe();
      broadcastRef.current = null;
      void supabase.removeChannel(channel);
    };
  }, [roomId]);

  /** Tell everyone else in the room to reload what they can see. */
  const announceRoomChanged = useCallback(() => {
    void broadcastRef.current?.send({ type: "broadcast", event: "room_changed", payload: {} });
  }, []);

  return { announceRoomChanged };
}
