"use client";

import { useEffect, useRef, useState } from "react";
import { PIN_MAP } from "@/lib/rides/pin";

const NEW_PICTURE_MS = 30_000;

/** "just now", "40 seconds ago", "3 minutes ago" */
export function lastSeen(seenAt: string, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(seenAt)) / 1000));
  if (seconds < 20) return "just now";
  if (seconds < 55) return `${Math.round(seconds / 10) * 10} seconds ago`;
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
}

/** A map picture, when there is a map. `changed` asks for a new one, at most every half minute. */
export function CarPicture({ path, body, changed, alt }: { path: string; body: object; changed: string; alt: string }) {
  const [picture, setPicture] = useState<string | null>(null);
  const askedAt = useRef(0);
  const key = JSON.stringify(body);

  useEffect(() => {
    if (Date.now() - askedAt.current < NEW_PICTURE_MS) return;
    askedAt.current = Date.now();
    void fetch(`/api/rides/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: key })
      .then(async (res) => { if (res.status === 200) setPicture(URL.createObjectURL(await res.blob())); })
      .catch(() => {});
  }, [path, key, changed]);
  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture); }, [picture]);

  if (!picture) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={picture} alt={alt} width={PIN_MAP.width} height={PIN_MAP.height} className="block h-auto w-full max-w-md rounded-card border border-border" />;
}

/** Where the rider's own car is. The words show with or without a map. */
export function CarMap({ ride, car }: { ride: string; car: { seenAt: string; minutesAway: number | null } }) {
  return (
    <div className="space-y-2">
      <CarPicture path="public/car" body={{ ride }} changed={car.seenAt} alt="Map with your car" />
      <p className="text-sm text-muted">{car.minutesAway !== null ? `About ${car.minutesAway} ${car.minutesAway === 1 ? "minute" : "minutes"} away. ` : ""}Last seen {lastSeen(car.seenAt)}.</p>
    </div>
  );
}
