"use client";

import { useState } from "react";
import { Button } from "@/components/ui";
import { CarMap } from "@/components/rides/car-map";
import { RideHelp } from "@/components/rides/ride-help";
import { useRidePolling } from "@/hooks/use-ride-polling";
import { rideCall } from "@/lib/rides/client";
import type { RiderView } from "@/lib/rides/rider-view";

/** The headline and the line under it. Only this rider's own wait, and never a push to leave. */
function words(ride: RiderView): [string, string] {
  switch (ride.status) {
    case "waiting":
      if (!ride.carFits) return ["You're in line", `No car tonight has ${ride.groupSize} seats. Cancel, then ask as two smaller groups, or call the officer.`];
      return ["You're in line", ride.waitMinutes === null ? "No car is driving yet. We'll keep your place." : `About ${ride.waitMinutes} minutes`];
    case "assigned": return [`${ride.driver?.name ?? "Your driver"} is coming for you`, `Be ready at ${ride.pickup}.`];
    case "arrived": return ["Your car is here", `Go to ${ride.pickup}. It waits ${ride.carWaitsMinutes} ${ride.carWaitsMinutes === 1 ? "minute" : "minutes"}.`];
    case "picked_up": return ["On your way home", ride.stopsBefore ? `${ride.stopsBefore} ${ride.stopsBefore === 1 ? "stop" : "stops"} before yours` : "Yours is the next stop"];
    case "dropped_off": return ["You're home", "Good night."];
    case "no_show": return ["You missed your car", "Get back in line with one tap. Your address is still here."];
    case "unfinished": return ["This ride is over", "Nobody told us how it ended. Not home yet? Call the officer or 911."];
    case "cancelled": return ["Ride cancelled", "You can ask again any time tonight."];
  }
}

const OPEN = ["waiting", "assigned", "arrived"];

export function RiderStatus({ ride, onDone, onFriend }: { ride: string; onDone: () => void; onFriend?: () => void }) {
  const { data, missing, refresh, minutesOld } = useRidePolling<RiderView>("public/status", { ride });
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function act(action: "cancel" | "rejoin") {
    setBusy(true);
    setProblem(null);
    const answer = await rideCall("public/act", { ride, action });
    if (!answer.ok) setProblem(answer.error);
    await refresh();
    setBusy(false);
    setSure(false);
  }

  if (missing) return <div className="space-y-4"><p className="text-sm">We couldn&apos;t find that ride any more.</p><Button size="lg" className="w-full" onClick={onDone}>Ask for a ride</Button></div>;
  if (!data) return <p className="text-sm text-muted">Looking for your ride…</p>;
  const [title, detail] = words(data);
  return (
    <div className="space-y-6">
      <div role="status" aria-live="polite" className="space-y-2">
        <p className="text-sm text-muted">{data.eventTitle}</p>
        <h1 className="text-[26px] font-semibold leading-tight tracking-tight">{title}</h1>
        <p className="text-lg">{detail}</p>
        {data.address && <p className="text-sm text-muted">Going to {data.address}</p>}
        {data.driver && <p className="text-sm text-muted">{data.driver.name}, {data.driver.car}</p>}
        {data.lastCall && data.status === "waiting" && <p className="text-sm font-medium">Last call. Cars keep going until everyone who asked is home.</p>}
        {minutesOld > 0 && <p className="text-sm text-muted">No connection. Last checked {minutesOld} min ago. Your place is safe.</p>}
      </div>
      {data.car && <CarMap ride={ride} car={data.car} />}
      {problem && <p role="alert" className="text-sm font-medium text-error">{problem}</p>}
      {data.status === "no_show" && <Button size="lg" className="h-14 w-full text-base" loading={busy} onClick={() => act("rejoin")}>Get back in line</Button>}
      {(data.status === "dropped_off" || data.status === "cancelled" || data.status === "unfinished") && <Button size="lg" variant="secondary" className="w-full" onClick={onDone}>Ask for another ride</Button>}
      <RideHelp officerPhone={data.officerPhone} driver={data.driver} />
      {OPEN.includes(data.status) && (sure ? (
        <div className="space-y-2">
          <p className="text-sm">Cancel your ride? You lose your place in line.</p>
          <div className="flex gap-2">
            <Button size="lg" variant="secondary" className="flex-1" onClick={() => setSure(false)}>Keep it</Button>
            <Button size="lg" variant="secondary" className="flex-1" loading={busy} onClick={() => act("cancel")}>Yes, cancel it</Button>
          </div>
        </div>
      ) : <Button size="lg" variant="ghost" className="w-full" onClick={() => setSure(true)}>Cancel ride</Button>)}
      {OPEN.includes(data.status) && onFriend && <Button size="lg" variant="ghost" className="w-full" onClick={onFriend}>Ask for someone else too</Button>}
      {OPEN.includes(data.status) && <p className="text-xs text-muted">Keep this page. It updates by itself, and you can close it and come back.</p>}
    </div>
  );
}
