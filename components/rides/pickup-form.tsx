"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import { rideCall } from "@/lib/rides/client";
import type { RidePoint } from "@/lib/rides/match";
import type { RidePlace } from "@/lib/rides/places";

/** Where the cars leave from. Works without a map: stand there and use the phone's location. */
export function PickupForm({ eventId, now, onSaved }: { eventId: string; now?: { address: string; point: RidePoint; officerPhone: string | null }; onSaved: () => void }) {
  const [address, setAddress] = useState(now?.address ?? "");
  const [point, setPoint] = useState<RidePoint | null>(now?.point ?? null);
  const [phone, setPhone] = useState(now?.officerPhone ?? "");
  const [places, setPlaces] = useState<RidePlace[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);

  useEffect(() => {
    const mine = ++turn.current;
    if (point || address.trim().length < 3) { setPlaces([]); return; }
    const timer = setTimeout(async () => {
      const found = await rideCall<{ places: RidePlace[]; mapDown?: boolean }>(`events/${eventId}/places`, { q: address });
      if (mine !== turn.current) return;
      setPlaces(found.ok ? found.data.places : []);
      if (!found.ok || found.data.mapDown) setNote("The map isn't answering. Stand at the pickup point and tap Use where I am.");
    }, 300);
    return () => clearTimeout(timer);
  }, [address, point, eventId]);

  function takeLocation() {
    const failed = () => setNote("Your phone didn't share its location. Allow it in settings, or pick an address from the list.");
    if (!navigator.geolocation) return failed();
    navigator.geolocation.getCurrentPosition(({ coords }) => { setPoint({ lat: coords.latitude, lng: coords.longitude }); setNote("Using where you are now."); }, failed, { enableHighAccuracy: true, timeout: 10_000 });
  }

  async function save() {
    if (address.trim().length < 3) return setNote("Enter the address riders should go to.");
    if (!point) return setNote("Pick the address from the list, or tap Use where I am.");
    setBusy(true);
    const r = await mutate(`/api/rides/events/${eventId}`, { method: "PUT", body: { address: address.trim(), lat: point.lat, lng: point.lng, officerPhone: phone.trim() || null } }, { success: "Saved", failure: "That wasn't saved. Try again." });
    setBusy(false);
    if (r.ok) onSaved();
  }

  return (
    <form className="max-w-md space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Input label="Pickup point" placeholder="Street address" value={address} onChange={(e) => { setAddress(e.target.value); setPoint(null); setNote(null); }} />
      {places.length > 0 && (
        <ul className="m-0 list-none divide-y divide-border rounded-card border border-border p-0">
          {places.map((place) => (
            <li key={place.address}>
              <button type="button" className="flex min-h-12 w-full flex-col justify-center px-4 py-2 text-left" onClick={() => { setAddress(place.address); setPoint({ lat: place.lat, lng: place.lng }); setNote(null); }}>
                <span className="text-sm font-medium">{place.label}</span><span className="text-xs text-muted">{place.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Button size="sm" variant="secondary" onClick={takeLocation}>Use where I am</Button>
      <Input label="Officer riders can call" type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} hint="Shown to riders and drivers tonight." />
      {note && <p role="status" className="text-sm">{note}</p>}
      <Button type="submit" size="lg" loading={busy}>{now ? "Save" : "Turn on rides"}</Button>
    </form>
  );
}
