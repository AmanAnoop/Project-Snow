"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { rideCall } from "@/lib/rides/client";

/** Asks again every ten seconds while the page is on screen, and at once when it comes back. Keeps the last answer when one fails. */
export function useRidePolling<T>(path: string, body: object | null, everyMs = 10_000) {
  const [data, setData] = useState<T | null>(null);
  const [missing, setMissing] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const key = body ? JSON.stringify(body) : null;
  const turn = useRef(0);

  const refresh = useCallback(async () => {
    if (!key) return;
    const mine = ++turn.current;
    const answer = await rideCall<T>(path, JSON.parse(key));
    if (mine !== turn.current) return;
    setNow(Date.now());
    if (answer.ok) { setData(answer.data); setCheckedAt(Date.now()); setMissing(false); }
    else if (answer.status === 404) setMissing(true);
  }, [path, key]);

  useEffect(() => {
    turn.current += 1;
    setData(null); setMissing(false); setCheckedAt(null);
    if (!key) return;
    void refresh();
    const timer = setInterval(() => { setNow(Date.now()); if (document.visibilityState !== "hidden") void refresh(); }, everyMs);
    const back = () => { if (document.visibilityState !== "hidden") void refresh(); };
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", back); };
  }, [key, refresh, everyMs]);

  const minutesOld = checkedAt === null ? 0 : Math.floor((now - checkedAt) / 60_000);
  return { data, missing, refresh, minutesOld };
}
