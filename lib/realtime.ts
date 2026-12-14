import type { RealtimeChannel, RealtimePostgresChangesPayload, SupabaseClient } from "@supabase/supabase-js";

let sequence = 0;

/**
 * A channel topic no other mounted component uses. supabase-js hands back the
 * existing channel when a topic is reused, and adding `.on()` to a channel that
 * has already subscribed throws ("cannot add postgres_changes callbacks …
 * after subscribe()"). Two components using the same hook, or React StrictMode
 * running an effect twice, both reuse a topic, so every topic gets a suffix.
 */
export function uniqueChannelName(base: string): string {
  sequence += 1;
  return `${base}:${sequence}:${Math.random().toString(36).slice(2, 8)}`;
}

export interface PostgresChangeBinding {
  event: "*" | "INSERT" | "UPDATE" | "DELETE";
  table: string;
  schema?: string;
  filter?: string;
  handler: (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => void;
}

/**
 * Subscribe to postgres changes on a fresh channel. Every binding is attached
 * before `subscribe()`. Returns a cleanup that removes the channel; call it
 * from the effect cleanup.
 */
export function subscribeToChanges(
  supabase: SupabaseClient,
  base: string,
  bindings: PostgresChangeBinding[],
): () => void {
  let channel: RealtimeChannel | null = supabase.channel(uniqueChannelName(base));
  for (const b of bindings) {
    channel = channel.on(
      "postgres_changes" as never,
      { event: b.event, schema: b.schema ?? "public", table: b.table, ...(b.filter ? { filter: b.filter } : {}) } as never,
      b.handler as never,
    );
  }
  channel.subscribe();
  return () => {
    if (channel) {
      void supabase.removeChannel(channel);
      channel = null;
    }
  };
}
