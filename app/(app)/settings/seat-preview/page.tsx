"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button, EmptyState, ErrorState, PageHeader, QuickChoices, RowsSkeleton } from "@/components/ui";
import { SeatPreview, type PreviewSeat } from "@/components/members/seat-preview";
import { useOrg } from "@/hooks/use-org";

type Load =
  | { state: "loading" }
  | { state: "off" }
  | { state: "not_allowed" }
  | { state: "failed" }
  | { state: "ready"; seats: PreviewSeat[]; menu: string[] };

/** Preview as a seat (#290), behind seat_preview: the owner and president see the app as any seat. */
export default function SeatPreviewPage() {
  const { orgId, loading: orgLoading } = useOrg();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [seatId, setSeatId] = useState<string | null>(null);

  const latest = useRef(0);
  const fetchSeats = useCallback(async (id: string) => {
    const ask = ++latest.current;
    const settle = (next: Load) => { if (ask === latest.current) setLoad(next); };
    setLoad({ state: "loading" });
    try {
      const res = await fetch(`/api/members/seat-preview?org_id=${encodeURIComponent(id)}`, { cache: "no-store" });
      if (res.status === 404) return settle({ state: "off" });
      if (res.status === 403) return settle({ state: "not_allowed" });
      if (!res.ok) return settle({ state: "failed" });
      const data = (await res.json()) as { seats: PreviewSeat[]; menu: string[] };
      settle({ state: "ready", seats: data.seats, menu: data.menu });
    } catch {
      settle({ state: "failed" });
    }
  }, []);

  useEffect(() => {
    if (orgLoading || !orgId) return;
    setSeatId(null);
    void fetchSeats(orgId);
  }, [orgId, orgLoading, fetchSeats]);

  const seat = load.state === "ready" ? load.seats.find((s) => s.id === seatId) ?? null : null;

  return (
    <div className="mx-auto w-full max-w-[640px] space-y-4">
      <PageHeader title="Preview as a seat" description="See what someone in a seat would see, with example people and numbers." />
      {load.state === "loading" && <div role="status" aria-label="Loading the seats"><RowsSkeleton rows={4} faces={false} /></div>}
      {load.state === "off" && <EmptyState title="Seat preview isn't turned on" description="The platform admin turns it on one chapter at a time." />}
      {load.state === "not_allowed" && <EmptyState title="Only the owner and president can preview seats" description="Ask your president if you need to see what a seat can do." />}
      {load.state === "failed" && <ErrorState title="Couldn't load the seats" description="Check your connection and try again." onRetry={() => orgId && fetchSeats(orgId)} />}
      {load.state === "ready" && (
        load.seats.length === 0 ? (
          <EmptyState
            title="No seats yet"
            description="Add seats in Settings, then preview them here."
            action={<Button asChild variant="secondary"><Link href="/settings?tab=positions">Open seats in Settings</Link></Button>}
          />
        ) : (
          <>
            <h2 className="text-sm font-semibold text-foreground">Which seat?</h2>
            <QuickChoices
              label="Which seat?"
              value={seatId}
              options={load.seats.map((s) => ({ value: s.id, label: s.title, detail: `${s.permissions.length} ${s.permissions.length === 1 ? "permission" : "permissions"}` }))}
              onChange={setSeatId}
            />
            {seat && <SeatPreview seat={seat} menu={load.menu} />}
          </>
        )
      )}
    </div>
  );
}
