"use client";

import { useState, useEffect, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { subscribeToChanges } from "@/lib/realtime";

export function useUnreadNotifications() {
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/notifications?limit=100");
    if (!res.ok) {
      setCount(0);
      setLoading(false);
      return;
    }
    const data = (await res.json()) as Array<{ read_at: string | null }>;
    setCount(data.filter((n) => !n.read_at).length);
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh();

    const supabase = createClient();
    // The user lookup is async: if the effect is cleaned up before it
    // resolves (StrictMode, fast navigation) we must not subscribe at all.
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    supabase.auth.getUser().then(({ data: { user } }) => {
      if (cancelled || !user) return;
      unsubscribe = subscribeToChanges(supabase, "unread-notifications", [
        { event: "*", table: "notifications", filter: `user_id=eq.${user.id}`, handler: () => refresh() },
      ]);
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [refresh]);

  return { count, loading, refresh };
}
