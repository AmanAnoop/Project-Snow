"use client";

import { useEffect, useRef, useState } from "react";
import { PIN_MAP } from "@/lib/rides/pin";

const NEW_PICTURE_MS = 30_000;

/** "just now", "40 seconds ago", "3 minutes ago" */
export function lastSeen(seenAt: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(seenAt)) / 1000));
  if (seconds < 20) return "just now";
  if (seconds < 90) return `${Math.round(seconds / 10) * 10} seconds ago`;
  return `${Math.round(seconds / 60)} minutes ago`;
}

/** Where the rider's own car is. The words always show. The picture only when there is a map, and a new one at most every half minute. */
export function CarMap({ ride, car }: { ride: string; car: { seenAt: string; minutesAway: number | null } }) {
  const [picture, setPicture] = useState<string | null>(null);
  const askedAt = useRef(0);
  const { seenAt } = car;

  useEffect(() => {
    if (Date.now() - askedAt.current < NEW_PICTURE_MS) return;
    askedAt.current = Date.now();
    void fetch("/api/rides/public/car", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ride }) })
      .then(async (res) => { if (res.status === 200) setPicture(URL.createObjectURL(await res.blob())); })
      .catch(() => {});
  }, [ride, seenAt]);
  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture); }, [picture]);

  return (
    <div className="space-y-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {picture && <img src={picture} alt="Map with your car" width={PIN_MAP.width} height={PIN_MAP.height} className="block h-auto w-full rounded-card border border-border" />}
      <p className="text-sm text-muted">{car.minutesAway !== null ? `About ${car.minutesAway} ${car.minutesAway === 1 ? "minute" : "minutes"} away. ` : ""}Last seen {lastSeen(seenAt)}.</p>
    </div>
  );
}
