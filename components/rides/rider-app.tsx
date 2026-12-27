"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Input } from "@/components/ui";
import { RideHelp } from "@/components/rides/ride-help";
import { RiderForm, type OpenedEvent } from "@/components/rides/rider-form";
import { RiderStatus } from "@/components/rides/rider-status";
import { doorFromHash, remember, rideCall, type RideDoor } from "@/lib/rides/client";

const saved = remember<{ ride: string }>("touse-ride");

/** From a link, a code or an open ride to a car home. Opening it asks for nothing. */
export function RiderApp() {
  const [ready, setReady] = useState(false);
  const [ride, setRide] = useState<string | null>(null);
  const [door, setDoor] = useState<RideDoor | null>(null);
  const [event, setEvent] = useState<OpenedEvent | null>(null);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    const mine = saved.read().ride;
    if (mine) setRide(mine);
    else {
      const next = doorFromHash(window.location.hash);
      if (next) void open(next);
    }
    setReady(true);
  }, [open]);

  function askAgain() {
    saved.write(null);
    setRide(null);
    const next = door ?? doorFromHash(window.location.hash);
    if (next && !event) void open(next);
  }

  if (!ready) return null;
  if (ride) return <RiderStatus ride={ride} onDone={askAgain} />;
  if (door && event) return <RiderForm door={door} event={event} onAsked={(next) => { saved.write({ ride: next }); setRide(next); }} />;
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
