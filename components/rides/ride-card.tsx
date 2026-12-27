"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

export interface RideSummary {
  /** Riders can ask now. */
  on: boolean;
  /** Approved by an officer for this event. */
  drivers: number;
  /** "Safe rides home arranged" on the risk checklist: rides are on, with at least one approved driver. */
  arranged: boolean;
  /** This person can run the night. */
  manage: boolean;
}

/** Null while it loads, with the feature off, or when it can't be read. The page then shows nothing about rides. */
export function useRideSummary(eventId: string): RideSummary | null {
  const [summary, setSummary] = useState<RideSummary | null>(null);
  useEffect(() => {
    let current = true;
    setSummary(null);
    fetch(`/api/rides/events/${eventId}/summary`, { cache: "no-store" })
      .then(async (res) => { if (res.ok && current) setSummary(await res.json()); })
      .catch(() => {});
    return () => { current = false; };
  }, [eventId]);
  return summary;
}

/** Under "Safe rides home arranged" on the risk checklist, while it isn't done. */
export function RideChecklistLink({ eventId }: { eventId: string }) {
  const rides = useRideSummary(eventId);
  if (!rides?.manage || rides.arranged) return null;
  return <Link className={action} href={`/rides/${eventId}`}>{rides.on ? "Approve a Safe Rides driver to tick this" : "Turn on Safe Rides to tick this"}</Link>;
}

const action = "inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4";

/** Rides home, on an event's page. It loads itself and takes no space while there is nothing to offer. */
export function RideCard({ eventId }: { eventId: string }) {
  const rides = useRideSummary(eventId);
  if (!rides || (!rides.on && !rides.manage)) return null;
  return (
    <section aria-label="Safe rides" className="rounded-card border border-border p-4">
      <h2 className="text-sm font-semibold">Safe rides</h2>
      <p className="text-sm text-muted">
        {!rides.on ? "Rides aren't on for this event yet." : rides.arranged ? "Free, sober rides home. No reason needed." : rides.manage ? "Rides are on, but no driver is approved yet." : "Free, sober rides home. Drivers are still being arranged."}
      </p>
      <div className="flex flex-wrap gap-x-4">
        {rides.on && <a className={action} href={`/ride#event=${eventId}`}>Get a ride</a>}
        {rides.on && <Link className={action} href={`/rides/${eventId}/drive`}>Drive</Link>}
        {rides.manage && <Link className={action} href={`/rides/${eventId}`}>{rides.on ? "Run the night" : "Turn on rides"}</Link>}
      </div>
    </section>
  );
}
