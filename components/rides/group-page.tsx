"use client";

import { useEffect, useState } from "react";
import { RideHelp } from "@/components/rides/ride-help";
import { useRidePolling } from "@/hooks/use-ride-polling";
import { doorFromHash } from "@/lib/rides/client";

interface Totals { label: string; event_title: string; officer_phone: string | null; waiting: number; on_the_way: number; home: number }

/** For a group's own contact: how many of theirs are waiting, on the way and home. */
export function GroupPage() {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => { setToken(doorFromHash(window.location.hash)?.token ?? null); }, []);
  const { data, missing, minutesOld } = useRidePolling<Totals>("public/group", token ? { token } : null);
  if (token === undefined) return null;
  if (token === null || missing) return <p className="text-sm">This link isn&apos;t open. Ask the officer for a new one.</p>;
  if (!data) return <p className="text-sm text-muted">Opening…</p>;
  return (
    <div className="space-y-6">
      <div><p className="text-sm text-muted">{data.event_title}</p><h1 className="text-xl font-semibold tracking-tight">{data.label}: rides home</h1></div>
      <dl className="m-0 grid grid-cols-3 gap-2 text-center" aria-live="polite">
        {([["Waiting", data.waiting], ["On the way", data.on_the_way], ["Home", data.home]] as const).map(([name, n]) => (
          <div key={name} className="flex flex-col-reverse"><dt className="text-sm text-muted">{name}</dt><dd className="m-0 text-3xl font-semibold tabular-nums">{n}</dd></div>
        ))}
      </dl>
      <p className="text-sm text-muted">Counts people who asked with your group&apos;s link. Names and addresses stay private.</p>
      {minutesOld > 0 && <p className="text-sm text-muted">No connection. Last checked {minutesOld} min ago.</p>}
      <RideHelp officerPhone={data.officer_phone} />
    </div>
  );
}
