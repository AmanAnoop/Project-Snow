"use client";

import { useEffect, useRef, useState } from "react";

const EVERY_MS = 10_000;

/**
 * During a drive: keeps the screen awake and says where the car is about every
 * ten seconds. Refused or missing location changes nothing else. Returns true
 * while riders can't see the car.
 */
export function useDriveSharing(active: boolean, onPlace: (lat: number, lng: number) => void): boolean {
  const [hidden, setHidden] = useState(false);
  const send = useRef(onPlace);
  useEffect(() => { send.current = onPlace; });

  useEffect(() => {
    if (!active) { setHidden(false); return; }
    if (!navigator.geolocation) { setHidden(true); return; }
    let last = 0;
    const watch = navigator.geolocation.watchPosition(({ coords }) => {
      setHidden(false);
      if (Date.now() - last < EVERY_MS) return;
      last = Date.now();
      send.current(coords.latitude, coords.longitude);
    }, () => setHidden(true), { enableHighAccuracy: true, maximumAge: 5_000 });
    return () => navigator.geolocation.clearWatch(watch);
  }, [active]);

  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let over = false;
    // The phone drops it whenever another app is in front, such as the directions.
    const hold = () => {
      if (document.visibilityState === "hidden") return;
      navigator.wakeLock.request("screen").then((next) => { if (over) void next.release().catch(() => {}); else lock = next; }, () => {});
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => { over = true; document.removeEventListener("visibilitychange", hold); void lock?.release().catch(() => {}); };
  }, [active]);

  return hidden;
}
