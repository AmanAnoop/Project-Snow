"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus } from "lucide-react";
import { Button, Modal, Select } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import { formatInZone } from "@/lib/datetime";
import { useOrg } from "@/hooks/use-org";

interface EventOption {
  id: string;
  title: string;
  starts_at: string;
}

/**
 * "Trip from event". With `eventId` (on an event page) it creates or opens the
 * event's trip straight away; without it, it asks which event first.
 */
export function TripFromEventButton({
  eventId,
  label = "Trip from event",
  size = "sm",
  variant = "secondary",
}: {
  eventId?: string;
  label?: string;
  size?: "sm" | "md";
  variant?: "primary" | "secondary";
}) {
  const router = useRouter();
  const { orgId, orgTimeZone } = useOrg();
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<EventOption[]>([]);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !orgId) return;
    let cancelled = false;
    (async () => {
      const res = await fetch(`/api/events?org_id=${encodeURIComponent(orgId)}`);
      if (!res.ok || cancelled) return;
      const rows = (await res.json()) as Array<EventOption & { status?: string }>;
      const since = Date.now() - 7 * 86_400_000;
      setEvents(rows.filter((e) => e.status !== "cancelled" && new Date(e.starts_at).getTime() >= since));
    })();
    return () => {
      cancelled = true;
    };
  }, [open, orgId]);

  async function create(id: string) {
    if (!orgId || !id) return;
    setBusy(true);
    const r = await mutate<{ trip: { id: string }; existing: boolean }>(
      "/api/greek/travel/from-event",
      { method: "POST", body: { orgId, eventId: id } },
      { failure: "Couldn't create the trip" },
    );
    setBusy(false);
    if (r.ok) {
      setOpen(false);
      router.push(`/travel/${r.data.trip.id}`);
    }
  }

  return (
    <>
      <Button
        size={size}
        variant={variant}
        icon={<CalendarPlus size={14} />}
        loading={busy && Boolean(eventId)}
        onClick={() => (eventId ? create(eventId) : setOpen(true))}
      >
        {label}
      </Button>
      {!eventId && (
        <Modal
          open={open}
          onClose={() => setOpen(false)}
          title="Create a trip from an event"
          footer={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button loading={busy} disabled={!chosen} onClick={() => create(chosen)}>Create trip</Button>
            </>
          }
        >
          <div className="ds-page-stack" style={{ gap: 12 }}>
            <p className="type-small" style={{ margin: 0 }}>
              The trip takes the event&apos;s name, dates and place. Members going to the event are added as attending.
              If the event already has a trip, it opens instead.
            </p>
            <Select
              label="Event"
              value={chosen}
              onChange={(e) => setChosen(e.target.value)}
              placeholder="Choose an event…"
              options={events.map((e) => ({ value: e.id, label: `${e.title} · ${formatInZone(e.starts_at, "date", orgTimeZone)}` }))}
            />
          </div>
        </Modal>
      )}
    </>
  );
}
