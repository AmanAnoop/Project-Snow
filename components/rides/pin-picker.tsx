"use client";

import { useEffect, useState } from "react";
import type { RideDoor } from "@/lib/rides/client";
import type { RidePoint } from "@/lib/rides/match";
import { PIN_MAP, pointAt } from "@/lib/rides/pin";

/** Tap the map to move the pin. The map is a plain picture, so it needs no library. Shows nothing when there is no map. */
export function PinPicker({ door, point, onMove }: { door: RideDoor; point: RidePoint; onMove: (point: RidePoint) => void }) {
  const [picture, setPicture] = useState<string | null>(null);
  const [none, setNone] = useState(false);
  const { lat, lng } = point;
  const key = JSON.stringify(door);

  useEffect(() => {
    let current = true;
    let made: string | null = null;
    fetch("/api/rides/public/map", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...JSON.parse(key), lat, lng }) })
      .then(async (res) => {
        const blob = res.status === 200 ? await res.blob() : null;
        if (!current) return;
        if (!blob) { setNone(true); return; }
        made = URL.createObjectURL(blob);
        setPicture(made);
      })
      .catch(() => { if (current) setNone(true); });
    return () => { current = false; if (made) URL.revokeObjectURL(made); };
  }, [key, lat, lng]);

  if (none) return <p className="text-sm text-muted">There is no map right now. Type the address instead.</p>;
  if (!picture) return <p className="text-sm text-muted">Loading the map…</p>;
  return (
    <button
      type="button"
      className="block w-full overflow-hidden rounded-card border border-border p-0"
      aria-label="Map. Tap where you're going to move the pin."
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        if (!e.clientX || !box.width) return;
        onMove(pointAt(point, ((e.clientX - box.left) / box.width) * PIN_MAP.width, ((e.clientY - box.top) / box.height) * PIN_MAP.height));
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={picture} alt="" width={PIN_MAP.width} height={PIN_MAP.height} className="block h-auto w-full" />
    </button>
  );
}
