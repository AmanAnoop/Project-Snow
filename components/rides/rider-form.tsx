"use client";

import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Button, Input } from "@/components/ui";
import { PinPicker } from "@/components/rides/pin-picker";
import { RideHelp } from "@/components/rides/ride-help";
import { remember, rideCall, type RideDoor } from "@/lib/rides/client";
import type { RidePoint } from "@/lib/rides/match";
import type { RidePlace } from "@/lib/rides/places";

export interface OpenedEvent {
  eventTitle: string;
  pickup: string;
  lat: number;
  lng: number;
  officerPhone: string | null;
  lastCall: boolean;
  mostSeats: number | null;
  you: { name: string; phone: string | null } | null;
}

interface Person { name: string; phone: string; address: string; point: RidePoint | null }
const person = remember<Person>("touse-rider");
const round = "inline-flex size-11 items-center justify-center rounded-full border border-border text-foreground disabled:opacity-40";

/** One screen and one button. Everything already known is filled in. */
export function RiderForm({ ride, door, event, forFriend = false, notice, onSending, onRefused, onUnsure, onAsked }: {
  /** This ride's key. The same for every try, so a second tap never asks for a second ride. */
  ride: string;
  door: RideDoor;
  event: OpenedEvent;
  forFriend?: boolean;
  notice?: string | null;
  onSending: (name: string) => void;
  /** Answered no, so nothing was taken. */
  onRefused: () => void;
  /** No clear answer: it may have been taken. */
  onUnsure: (name: string) => void;
  onAsked: (name: string) => void;
}) {
  const [known] = useState(() => {
    // The helper already has a ride of their own, so nothing of theirs is filled in.
    if (forFriend) return { name: "", phone: "", address: "", point: null };
    const saved = person.read();
    return { name: saved.name ?? event.you?.name.split(" ")[0] ?? "", phone: saved.phone ?? event.you?.phone ?? "", address: saved.address ?? "", point: saved.point ?? null };
  });
  const [name, setName] = useState(known.name);
  const [phone, setPhone] = useState(known.phone);
  const [address, setAddress] = useState(known.address);
  const [point, setPoint] = useState<RidePoint | null>(known.point);
  const [isKnown, setIsKnown] = useState(Boolean(known.name && known.phone));
  const [forSomeoneElse, setForSomeoneElse] = useState(forFriend);
  const [groupSize, setGroupSize] = useState(1);
  const [places, setPlaces] = useState<RidePlace[]>([]);
  const [mapDown, setMapDown] = useState(false);
  const [pinning, setPinning] = useState(false);
  const [problem, setProblem] = useState<{ text: string; tooFar?: boolean } | null>(null);
  const [sending, setSending] = useState(false);
  // Known at once, so a second tap in the same moment sends nothing.
  const asking = useRef(false);
  const search = useRef(0);

  // Looks up what was typed, once typing pauses. A picked address or a pin isn't looked up again.
  useEffect(() => {
    const turn = ++search.current;
    if (point || address.trim().length < 3) { setPlaces([]); return; }
    const timer = setTimeout(async () => {
      const found = await rideCall<{ places: RidePlace[]; mapDown?: boolean }>("public/places", { ...door, q: address });
      if (turn !== search.current) return;
      setPlaces(found.ok ? found.data.places : []);
      setMapDown(!found.ok || found.data.mapDown === true);
    }, 300);
    return () => clearTimeout(timer);
  }, [address, point, door]);

  function notMe() {
    person.write(null);
    setName(""); setPhone(""); setAddress(""); setPoint(null); setIsKnown(false);
  }

  async function ask() {
    if (asking.current) return;
    if (address.trim().length < 3) return setProblem({ text: "Enter the address you're going to." });
    if (!name.trim()) return setProblem({ text: "Enter a first name, so the driver knows who to look for." });
    if (!phone.trim() && !forSomeoneElse) return setProblem({ text: "Enter a phone number, so we can reach you." });
    setProblem(null);
    asking.current = true;
    setSending(true);
    onSending(name.trim());
    const answer = await rideCall("public/request", {
      ...door, ride, name: name.trim(), phone: phone.trim(), forSomeoneElse, groupSize, address: address.trim(), ...(point ? { lat: point.lat, lng: point.lng } : {}),
    });
    asking.current = false;
    setSending(false);
    if (!answer.ok) {
      // No answer, a broken one, or a ride with other details is there already: settle that before anything else.
      if (answer.status === 0 || answer.status >= 500 || answer.data.already === true) return onUnsure(name.trim());
      onRefused();
      return setProblem({ text: answer.error, tooFar: answer.data.tooFar === true });
    }
    if (!forSomeoneElse) person.write({ name: name.trim(), phone: phone.trim(), address: address.trim(), point });
    onAsked(name.trim());
  }

  const who = forSomeoneElse ? "Their" : "Your";
  return (
    <form className="space-y-5 pb-32" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Get a ride home</h1>
        <p className="mt-1 text-sm text-muted">From {event.pickup}. Free, with a sober driver.</p>
        {event.lastCall && <p className="mt-2 text-sm font-medium">Last call. Cars keep going until everyone who asked is home.</p>}
      </div>

      <div className="space-y-2">
        <Input label="Where to?" autoComplete="street-address" placeholder="Street address" value={address} onChange={(e) => { setAddress(e.target.value); setPoint(null); }} />
        {places.length > 0 && (
          <ul className="m-0 list-none divide-y divide-border rounded-card border border-border p-0">
            {places.map((place) => (
              <li key={place.address}>
                <button type="button" className="flex min-h-12 w-full flex-col justify-center px-4 py-2 text-left" onClick={() => { setAddress(place.address); setPoint({ lat: place.lat, lng: place.lng }); setPinning(false); }}>
                  <span className="text-sm font-medium">{place.label}</span><span className="text-xs text-muted">{place.detail}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {mapDown && !point && <p className="text-sm text-muted">The map isn&apos;t answering. Type the whole address, and your driver will find it.</p>}
        {pinning ? (
          <PinPicker door={door} point={point ?? { lat: event.lat, lng: event.lng }} onMove={(next) => { setPoint(next); if (address.trim().length < 3) setAddress("Pin on the map"); }} />
        ) : (
          <button type="button" className="min-h-11 text-sm font-medium underline underline-offset-4" onClick={() => setPinning(true)}>Use a pin on the map</button>
        )}
      </div>

      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">How many people?</span>
        <div className="flex items-center gap-3">
          <button type="button" className={round} aria-label="One fewer person" disabled={groupSize <= 1} onClick={() => setGroupSize(groupSize - 1)}><Minus size={16} aria-hidden /></button>
          <span className="w-6 text-center text-lg font-semibold tabular-nums" aria-live="polite">{groupSize}</span>
          <button type="button" className={round} aria-label="One more person" disabled={groupSize >= 12} onClick={() => setGroupSize(groupSize + 1)}><Plus size={16} aria-hidden /></button>
        </div>
      </div>
      {event.mostSeats !== null && groupSize > event.mostSeats && <p className="text-sm text-muted">The biggest car tonight has {event.mostSeats} seats. Ask as two smaller groups to go sooner.</p>}

      {isKnown && !forSomeoneElse ? (
        <div className="flex min-h-11 items-center justify-between gap-3 text-sm">
          <span className="min-w-0 truncate">{name}, {phone}</span>
          <button type="button" className="min-h-11 shrink-0 font-medium underline underline-offset-4" onClick={notMe}>Not you?</button>
        </div>
      ) : (
        <div className="space-y-3">
          <Input label={`${who} first name`} autoComplete={forSomeoneElse ? "off" : "given-name"} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          <Input label={forSomeoneElse ? "Their phone, or yours" : "Your phone"} type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} hint={forSomeoneElse ? "Leave it empty if nobody has a free one. A phone can have one open ride." : "We text you about this ride only, and delete it after 7 days."} />
        </div>
      )}
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input
          type="checkbox" className="size-5" checked={forSomeoneElse}
          onChange={(e) => { setForSomeoneElse(e.target.checked); if (e.target.checked && isKnown) { setName(""); setAddress(""); setPoint(null); } }}
        />
        This is for someone else
      </label>

      {notice && !problem && <p role="status" className="text-sm font-medium">{notice}</p>}
      {problem && (
        <div role="alert" className="text-sm font-medium text-error">{problem.text}</div>
      )}
      {problem?.tooFar && <RideHelp officerPhone={event.officerPhone} />}

      <div className="fixed inset-x-0 bottom-0 border-t border-border bg-bg p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <Button type="submit" size="lg" className="mx-auto flex h-14 w-full max-w-md text-base" loading={sending}>Get me home</Button>
      </div>
    </form>
  );
}
