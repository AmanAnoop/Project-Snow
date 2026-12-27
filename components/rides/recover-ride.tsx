"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { rideCall } from "@/lib/rides/client";
import type { RiderView } from "@/lib/rides/rider-view";

/**
 * After an answer got lost, or a page closed while it was asking: finds out
 * whether the ride was taken, before anything can be changed. So nobody is told
 * they are going to a new address when the car has the old one.
 */
export function RecoverRide({ ride, onKeep, onCancelled, onNeverArrived }: { ride: string; onKeep: () => void; onCancelled: () => void; onNeverArrived: () => void }) {
  const [found, setFound] = useState<RiderView | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const look = useCallback(async () => {
    const answer = await rideCall<RiderView>("public/status", { ride });
    if (answer.ok) { setFound(answer.data); setOffline(false); return true; }
    if (answer.status === 404) { onNeverArrived(); return true; }
    setOffline(true);
    return false;
  }, [ride, onNeverArrived]);

  useEffect(() => {
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = async () => { if (!over && !(await look()) && !over) timer = setTimeout(again, 5_000); };
    void again();
    return () => { over = true; clearTimeout(timer); };
  }, [look]);

  async function cancel() {
    setBusy(true);
    setProblem(null);
    const answer = await rideCall("public/act", { ride, action: "cancel" });
    setBusy(false);
    if (answer.ok) onCancelled();
    else setProblem(answer.error);
  }

  if (!found) {
    return (
      <div className="space-y-4" role="status">
        <h1 className="text-xl font-semibold tracking-tight">Checking your ride</h1>
        <p className="text-sm">{offline ? "No connection yet. We keep trying, and you don't have to ask again." : "The answer got lost. Looking whether you're in line…"}</p>
        {offline && <Button size="lg" variant="secondary" className="w-full" onClick={() => void look()}>Check now</Button>}
      </div>
    );
  }
  const open = ["waiting", "assigned", "arrived"].includes(found.status);
  return (
    <div className="space-y-5">
      <div role="status">
        <h1 className="text-xl font-semibold tracking-tight">{open ? "We have your ride" : "Your ride"}</h1>
        {found.address && <p className="mt-2 text-lg">Going to {found.address}</p>}
        <p className="mt-1 text-sm text-muted">{found.name}, {found.groupSize === 1 ? "1 person" : `${found.groupSize} people`}</p>
      </div>
      {problem && <p role="alert" className="text-sm font-medium text-error">{problem}</p>}
      <Button size="lg" className="h-14 w-full text-base" onClick={onKeep}>{open ? "Keep this ride" : "See your ride"}</Button>
      {open && <Button size="lg" variant="secondary" className="w-full" loading={busy} onClick={cancel}>Cancel it and change something</Button>}
    </div>
  );
}
