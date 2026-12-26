"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ClipboardCheck, Phone, ShieldCheck, Users } from "lucide-react";
import { Alert, Button, Card, CardHeader, Input, Select, Textarea } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";

interface DayOfItem {
  key: string;
  label: string;
  proof_kind: string;
  proof_note: string | null;
  people: string[];
}

interface Props {
  eventId: string;
  orgId: string;
  items: DayOfItem[];
  people: Array<{ id: string; full_name: string; preferred_name: string | null }>;
  approved: boolean;
  canManage: boolean;
}

const name = (p: { full_name: string; preferred_name: string | null }) => p.preferred_name || p.full_name;

/** What officers need on the night: who's on duty, the plans, and a way to report. */
export function DayOfPanel({ eventId, orgId, items, people, approved, canManage }: Props) {
  const [reportOpen, setReportOpen] = useState(false);
  const [report, setReport] = useState({ description: "", severity: "medium" });
  const [sending, setSending] = useState(false);
  const byId = new Map(people.map((p) => [p.id, p]));
  const staffed = items.filter((i) => i.proof_kind === "people" && i.people.length > 0);
  const notes = items.filter((i) => i.proof_kind === "note" && (i.proof_note ?? "").trim());

  async function sendReport() {
    setSending(true);
    const r = await mutate(
      "/api/incidents",
      {
        method: "POST",
        body: { orgId, eventId, description: report.description, severity: report.severity, reportType: "incident", isAnonymous: false },
      },
      { success: "Incident reported. Risk officers can see it now." },
    );
    setSending(false);
    if (r.ok) {
      setReport({ description: "", severity: "medium" });
      setReportOpen(false);
    }
  }

  return (
    <div className="space-y-4">
      {!approved && (
        <Alert type="warning" title="This event isn't risk-approved." description="It should not go ahead until its checklist is approved." />
      )}
      <div className="flex flex-wrap gap-2">
        <Link href={`/events/${eventId}/checkin`} className="inline-flex h-11 items-center gap-2 rounded-control bg-ink px-3 text-sm font-medium text-ink-foreground no-underline">
          <ClipboardCheck size={15} aria-hidden /> Open check-in
        </Link>
        <Button variant="secondary" icon={<AlertTriangle size={15} />} onClick={() => setReportOpen((v) => !v)}>
          Report an incident
        </Button>
      </div>

      {reportOpen && (
        <Card>
          <CardHeader title="Report an incident" description="Goes to the risk officers right away. Stick to facts." />
          <div className="space-y-3">
            <Textarea label="What happened" value={report.description} onChange={(e) => setReport({ ...report, description: e.target.value })} />
            <Select
              label="How serious"
              value={report.severity}
              onChange={(e) => setReport({ ...report, severity: e.target.value })}
              options={[
                { value: "low", label: "Low" },
                { value: "medium", label: "Medium" },
                { value: "high", label: "High" },
                { value: "critical", label: "Critical — someone needs help now" },
              ]}
            />
            {report.severity === "critical" && (
              <Alert type="error" title="If anyone is in danger, call 911 first." />
            )}
            <Button onClick={sendReport} loading={sending} disabled={!report.description.trim()}>Send report</Button>
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="On duty" icon={<Users size={16} />} />
        {staffed.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody named on the checklist.</p>
        ) : (
          <ul className="m-0 list-none space-y-2 p-0">
            {staffed.map((i) => (
              <li key={i.key} className="text-sm">
                <span className="font-medium text-foreground">{i.label}: </span>
                <span className="text-foreground">{i.people.map((id) => (byId.get(id) ? name(byId.get(id)!) : "Member")).join(", ")}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="Plans" icon={<ShieldCheck size={16} />} />
        {notes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No plans written on the checklist.</p>
        ) : (
          <ul className="m-0 list-none space-y-3 p-0">
            {notes.map((i) => (
              <li key={i.key}>
                <p className="text-xs font-medium text-muted-foreground">{i.label}</p>
                <p className="text-sm text-foreground whitespace-pre-wrap">{i.proof_note}</p>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Phone size={12} aria-hidden /> Emergency: 911
        </p>
      </Card>
      {!canManage && <p className="text-xs text-muted-foreground">Only officers can change the checklist.</p>}
    </div>
  );
}

interface Debrief {
  actual_attendance: number | null;
  went_well: string | null;
  to_improve: string | null;
  had_incident: boolean;
  incident_report_id: string | null;
}

/** After the event: what happened, what to change, and any incident to file. */
export function DebriefPanel({ eventId, expected }: { eventId: string; expected: number | null }) {
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState<Debrief | null>(null);
  const [form, setForm] = useState({ attendance: "", wentWell: "", toImprove: "", hadIncident: false, incident: "", severity: "medium" });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/events/${eventId}/debrief`)
      .then((r) => (r.ok ? r.json() : { debrief: null }))
      .then(({ debrief }: { debrief: Debrief | null }) => {
        if (cancelled) return;
        setSaved(debrief);
        if (debrief) {
          setForm((f) => ({
            ...f,
            attendance: debrief.actual_attendance != null ? String(debrief.actual_attendance) : "",
            wentWell: debrief.went_well ?? "",
            toImprove: debrief.to_improve ?? "",
            hadIncident: debrief.had_incident,
          }));
        }
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  async function save() {
    setSaving(true);
    const fileIncident = form.hadIncident && !saved?.incident_report_id && form.incident.trim();
    const r = await mutate<{ debrief: Debrief }>(
      `/api/events/${eventId}/debrief`,
      {
        method: "PUT",
        body: {
          actualAttendance: form.attendance ? Number(form.attendance) : null,
          wentWell: form.wentWell,
          toImprove: form.toImprove,
          hadIncident: form.hadIncident,
          incident: fileIncident ? { description: form.incident, severity: form.severity } : undefined,
        },
      },
      { success: fileIncident ? "Debrief saved and incident filed" : "Debrief saved" },
    );
    setSaving(false);
    if (r.ok) {
      setSaved(r.data.debrief);
      setForm((f) => ({ ...f, incident: "" }));
    }
  }

  if (!loaded) return <p className="text-sm text-muted-foreground">Loading…</p>;

  return (
    <Card>
      <CardHeader title="Debrief" description="For officers. What happened, and what to do differently next time." />
      <div className="space-y-3">
        <Input
          label={`Actual attendance${expected ? ` (expected ${expected})` : ""}`}
          type="number"
          min={0}
          value={form.attendance}
          onChange={(e) => setForm({ ...form, attendance: e.target.value })}
        />
        <Textarea label="What went well" value={form.wentWell} onChange={(e) => setForm({ ...form, wentWell: e.target.value })} />
        <Textarea label="What to change next time" value={form.toImprove} onChange={(e) => setForm({ ...form, toImprove: e.target.value })} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.hadIncident} onChange={(e) => setForm({ ...form, hadIncident: e.target.checked })} />
          Something happened that needs an incident report
        </label>
        {form.hadIncident && !saved?.incident_report_id && (
          <div className="space-y-3 rounded-lg border border-border p-3">
            <Textarea label="Describe the incident" value={form.incident} onChange={(e) => setForm({ ...form, incident: e.target.value })} />
            <Select
              label="How serious"
              value={form.severity}
              onChange={(e) => setForm({ ...form, severity: e.target.value })}
              options={["low", "medium", "high", "critical"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))}
            />
            <p className="text-xs text-muted-foreground">Filed to Risk Management, where it can be referred to standards.</p>
          </div>
        )}
        {saved?.incident_report_id && <p className="text-xs text-muted-foreground">An incident report was filed for this event.</p>}
        <Button onClick={save} loading={saving}>Save debrief</Button>
      </div>
    </Card>
  );
}
