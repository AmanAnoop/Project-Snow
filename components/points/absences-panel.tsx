"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, CardHeader, Input, Select } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import { formatDate } from "@/lib/utils";

interface Absence {
  id: string;
  member_id: string;
  reason: string;
  status: "pending" | "approved" | "declined";
  events: { title: string; starts_at: string } | null;
  member_profiles: { full_name: string } | null;
}

interface Data {
  canDecide: boolean;
  memberId: string | null;
  events: Array<{ id: string; title: string; starts_at: string }>;
  absences: Absence[];
}

const COLOR = { pending: "yellow", approved: "green", declined: "gray" } as const;

/** Excused absences. Shows nothing unless the chapter has them switched on. */
export function AbsencesPanel({ orgId }: { orgId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [eventId, setEventId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/attendance-points/absences?org_id=${encodeURIComponent(orgId)}`);
    const body = res.ok ? await res.json().catch(() => null) : null;
    setData(body?.on && Array.isArray(body.absences) ? (body as Data) : null);
  }, [orgId]);

  useEffect(() => { void load(); }, [load]);

  if (!data) return null;

  async function send(body: Record<string, unknown>, success: string) {
    setBusy(true);
    const r = await mutate("/api/attendance-points/absences", { method: "POST", body: { orgId, ...body } }, { success });
    setBusy(false);
    if (r.ok) {
      setEventId("");
      setReason("");
      await load();
    }
  }

  return (
    <Card>
      <CardHeader title="Excused absences" description="An approved absence doesn't lower attendance." />
      <div className="space-y-3">
        {data.memberId && (
          <div className="space-y-2">
            <Select
              label="Event you'll miss"
              value={eventId}
              onChange={(e) => setEventId(e.target.value)}
              placeholder={data.events.length ? "Choose an event" : "No events to choose"}
              options={data.events.map((e) => ({ value: e.id, label: `${e.title} · ${formatDate(e.starts_at)}` }))}
            />
            <Input label="Why" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
            <Button size="sm" loading={busy} disabled={!eventId || !reason.trim()} onClick={() => send({ action: "request", eventId, reason }, "Request sent")}>
              Ask to be excused
            </Button>
          </div>
        )}
        {data.absences.length > 0 && (
          <ul className="divide-y divide-border">
            {data.absences.map((a) => (
              <li key={a.id} className="py-2 space-y-1 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="font-medium">{a.member_profiles?.full_name ?? "Member"}</span> · {a.events?.title ?? "Event"}
                  </span>
                  <Badge label={a.status} color={COLOR[a.status]} />
                </div>
                <p className="text-muted-foreground break-words">{a.reason}</p>
                {data.canDecide && a.status === "pending" && a.member_id !== data.memberId && (
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy} onClick={() => send({ action: "decide", absenceId: a.id, approve: true }, "Approved")}>Approve</Button>
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => send({ action: "decide", absenceId: a.id, approve: false }, "Declined")}>Decline</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
