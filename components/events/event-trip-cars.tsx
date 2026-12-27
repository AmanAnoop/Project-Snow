"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ErrorState, Section, Skeleton } from "@/components/ui";
import { TripSeatingPanel, type TripDriverRow, type TripRiderRow } from "@/components/travel/trip-seating-panel";
import { usePermissions } from "@/hooks/use-permissions";

interface TripData {
  drivers: TripDriverRow[];
  riders: TripRiderRow[];
  rsvps: Array<{ member_id: string; status: string; member?: { full_name?: string | null } | null }>;
  members: Array<{ id: string; full_name: string }>;
}

/** The cars of this event's trip, the same ones as on the trip's own page. Shown only when the event has a trip. */
export function EventTripCars({ tripId, orgId }: { tripId: string; orgId: string }) {
  const { can } = usePermissions();
  const canManage = can("manage_travel") || can("edit_roster");
  const [data, setData] = useState<TripData | null>(null);
  const [failed, setFailed] = useState(false);
  const turn = useRef(0);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    setFailed(false);
    const res = await fetch(`/api/greek/travel/${tripId}?org_id=${encodeURIComponent(orgId)}`, { cache: "no-store" }).catch(() => null);
    const body = res?.ok ? await res.json().catch(() => null) : null;
    if (mine !== turn.current) return;
    if (body) setData(body as TripData);
    else setFailed(true);
  }, [tripId, orgId]);
  useEffect(() => { void load(); }, [load]);

  const names = useMemo(() => new Map([
    ...(data?.rsvps ?? []).flatMap((r) => (r.member?.full_name ? [[r.member_id, r.member.full_name] as const] : [])),
    ...(data?.members ?? []).map((m) => [m.id, m.full_name] as const),
  ]), [data]);

  return (
    <Section title="Getting there" action={<Link href={`/travel/${tripId}`} className="ds-tap text-xs font-medium text-muted no-underline hover:text-foreground">Open trip</Link>}>
      {failed ? (
        <ErrorState title={data ? "The cars may be out of date" : "The cars didn't load"} description="Check your connection and try again." onRetry={() => void load()} />
      ) : !data && <Skeleton className="h-24 w-full" />}
      {data && (
        <TripSeatingPanel
          tripId={tripId}
          orgId={orgId}
          canManage={canManage}
          drivers={data.drivers}
          riders={data.riders}
          attending={data.rsvps.filter((r) => r.status === "attending").map((r) => String(r.member_id))}
          memberNames={names}
          onChanged={() => void load()}
        />
      )}
    </Section>
  );
}
