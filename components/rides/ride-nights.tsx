"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { EmptyState, LoadView, LocalTime, PageHeader } from "@/components/ui";
import { useOrg } from "@/hooks/use-org";

interface Night { id: string; title: string; startsAt: string; on: boolean; driving: boolean }
const action = "inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4";

/** This week's events: get a ride, drive, or run the night. */
export function RideNights() {
  const { orgId } = useOrg();
  const [data, setData] = useState<{ manage: boolean; events: Night[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!orgId) return;
    setFailed(null);
    const res = await fetch(`/api/rides?orgId=${orgId}`, { cache: "no-store" }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (res?.ok) setData(body);
    else setFailed(typeof body?.error === "string" ? body.error : "Couldn't load the rides. Try again.");
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-4">
      <PageHeader title="Safe rides" description="Free, sober rides home. No reason needed." action={data?.manage ? <Link className={action} href="/rides/settings">Ride settings</Link> : undefined} />
      <LoadView loading={!data && !failed} error={failed} onRetry={load}>
        {data?.events.length === 0 && <EmptyState title="No rides this week" description={data.manage ? "Create an event first, then turn on rides for it here." : "When an event has rides, it shows up here."} />}
        <ul className="m-0 list-none divide-y divide-border p-0">
          {data?.events.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center justify-between gap-x-4 py-3">
              <span><span className="font-medium">{e.title}</span> <span className="block text-sm text-muted"><LocalTime iso={e.startsAt} /></span></span>
              <span className="flex flex-wrap gap-4">
                {e.on && <a className={action} href={`/ride#event=${e.id}`}>Get a ride</a>}
                {e.on && <Link className={action} href={`/rides/${e.id}/drive`}>{e.driving ? "Your drive" : "Drive"}</Link>}
                {data.manage && <Link className={action} href={`/rides/${e.id}`}>{e.on ? "Run the night" : "Turn on rides"}</Link>}
              </span>
            </li>
          ))}
        </ul>
      </LoadView>
    </div>
  );
}
