"use client";

import { useState, useEffect, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { subscribeToChanges } from "@/lib/realtime";

export function useUnreadNotifications() {
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    // An exact count from the database, so reading an alert on one device
    // clears it on the others too.
    const res = await fetch("/api/notifications?count=unread");
    if (res.ok) {
      const data = (await res.json()) as { unread?: number };
      setCount(Math.max(0, Number(data.unread ?? 0)));
    }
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

    // Live updates can pause while a phone sleeps; catch up when it wakes.
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    return () => {
      cancelled = true;
      unsubscribe?.();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refresh]);

  return { count, loading, refresh };
}
