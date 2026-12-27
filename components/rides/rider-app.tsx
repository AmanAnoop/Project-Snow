"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Input } from "@/components/ui";
import { RecoverRide } from "@/components/rides/recover-ride";
import { RideHelp } from "@/components/rides/ride-help";
import { RiderForm, type OpenedEvent } from "@/components/rides/rider-form";
import { RiderStatus } from "@/components/rides/rider-status";
import { doorFromHash, newRideSecret, remember, rideCall, type RideDoor } from "@/lib/rides/client";

/** A ride this phone asked for. A helper's phone can hold a few. */
interface Kept { ride: string; name: string }
/** Asked for, and no answer yet. */
interface Pending extends Kept { door: RideDoor }
interface Saved { rides: Kept[]; pending: Pending | null; door: RideDoor | null }
const store = remember<Saved>("touse-ride");

/** From a link, a code or an open ride to a car home. Opening it asks for nothing. */
export function RiderApp() {
  const [ready, setReady] = useState(false);
  const [rides, setRides] = useState<Kept[]>([]);
  const [shown, setShown] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  /** While true, the last ask is looked up and nothing can be edited. */
  const [unsure, setUnsure] = useState(false);
  const [forFriend, setForFriend] = useState(false);
  const [door, setDoor] = useState<RideDoor | null>(null);
  const [event, setEvent] = useState<OpenedEvent | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The key for the next ride. It only changes once a ride was taken or cancelled, so asking again never makes a second one.
  const [secret, setSecret] = useState(newRideSecret);
  const [formNumber, setFormNumber] = useState(0);

  // What is on screen is also what the phone remembers.
  const loaded = useRef(false);
  useEffect(() => { if (loaded.current) store.write(rides.length || pending || door ? { rides, pending, door } : null); }, [rides, pending, door]);

  const open = useCallback(async (next: RideDoor) => {
    setBusy(true);
    setProblem(null);
    const answer = await rideCall<OpenedEvent>("public/open", next);
    setBusy(false);
    if (!answer.ok) { setProblem(answer.error); return; }
    setDoor(next);
    setEvent(answer.data);
  }, []);

  useEffect(() => {
    const mine = store.read();
    const kept = mine.rides ?? [];
    const here = doorFromHash(window.location.hash);
    setRides(kept);
    setShown(kept[0]?.ride ?? null);
    setDoor(here ?? mine.door ?? null);
    if (mine.pending) { setPending(mine.pending); setSecret(mine.pending.ride); setUnsure(true); }
    else if (!kept.length && here) void open(here);
    loaded.current = true;
    setReady(true);
  }, [open]);

  const toForm = useCallback((next: RideDoor | null) => { setShown(null); if (next && !event) void open(next); }, [event, open]);
  const neverArrived = useCallback(() => {
    setUnsure(false);
    setPending(null);
    setNotice("Your ask didn't reach us. Tap Get me home again.");
    toForm(pending?.door ?? door);
  }, [pending, door, toForm]);

  function keep(next: Kept) {
    setRides((all) => [...all.filter((r) => r.ride !== next.ride), next]);
    setShown(next.ride);
    setPending(null);
    setUnsure(false);
    setNotice(null);
    setForFriend(false);
    setSecret(newRideSecret());
    setFormNumber((n) => n + 1);
  }

  function done(ride: string) {
    setRides((all) => all.filter((r) => r.ride !== ride));
    toForm(door);
  }

  if (!ready) return null;
  const form = door && event && (
    <RiderForm
      key={formNumber} ride={secret} door={door} event={event} forFriend={forFriend} notice={notice}
      onSending={(name) => { setNotice(null); setPending({ ride: secret, name, door }); }}
      onRefused={() => setPending(null)}
      onUnsure={(name) => { setPending({ ride: secret, name, door }); setUnsure(true); }}
      onAsked={(name) => keep({ ride: secret, name })}
    />
  );

  if (unsure && pending) {
    return (
      <>
        <RecoverRide
          ride={pending.ride} onNeverArrived={neverArrived} onKeep={() => keep(pending)}
          onCancelled={() => { setUnsure(false); setPending(null); setSecret(newRideSecret()); setNotice("That ride is cancelled. Change what you need, then tap Get me home."); toForm(pending.door); }}
        />
        {/* What they typed waits here, out of reach, until the last ask is settled. */}
        {form && <div hidden>{form}</div>}
      </>
    );
  }
  if (shown) {
    return (
      <div className="space-y-6">
        {rides.length > 1 && (
          <div role="group" aria-label="Rides on this phone" className="flex flex-wrap gap-2">
            {rides.map((r) => <Button key={r.ride} variant={r.ride === shown ? "primary" : "secondary"} aria-pressed={r.ride === shown} onClick={() => setShown(r.ride)}>{r.name}</Button>)}
          </div>
        )}
        <RiderStatus key={shown} ride={shown} onDone={() => done(shown)} onFriend={door ? () => { setForFriend(true); setFormNumber((n) => n + 1); toForm(door); } : undefined} />
      </div>
    );
  }
  if (form) {
    return (
      <>
        {rides.length > 0 && <Button variant="ghost" className="mb-4" onClick={() => { setForFriend(false); setShown(rides[0].ride); }}>Back to {rides[0].name}&apos;s ride</Button>}
        <div>{form}</div>
      </>
    );
  }
  if (busy && !code) return <p className="text-sm text-muted">Opening…</p>;
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void open({ code }); }}>
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Get a ride home</h1>
        <p className="mt-1 text-sm text-muted">Enter the code from the poster or the door.</p>
      </div>
      <Input label="6-character code" autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={12} value={code} onChange={(e) => setCode(e.target.value)} className="text-center text-2xl font-semibold tracking-[0.3em]" />
      {problem && <p role="alert" className="text-sm font-medium text-error">{problem}</p>}
      <Button type="submit" size="lg" className="h-14 w-full text-base" loading={busy} disabled={code.replace(/[\s-]/g, "").length !== 6}>Continue</Button>
      <RideHelp officerPhone={null} />
    </form>
  );
}
