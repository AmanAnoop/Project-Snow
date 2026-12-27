"use client";

import { useState } from "react";
import { Alert, Button, Card, CardHeader, Select, Textarea } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";

/** A report to the risk officers, tied to this event. Anyone working the event can send one. */
export function IncidentForm({ orgId, eventId, onSent }: { orgId: string; eventId: string; onSent: () => void }) {
  const [report, setReport] = useState({ description: "", severity: "medium" });
  const [sending, setSending] = useState(false);
  async function send() {
    setSending(true);
    const r = await mutate("/api/incidents", { method: "POST", body: { orgId, eventId, description: report.description, severity: report.severity, reportType: "incident", isAnonymous: false } }, { success: "Incident reported. Risk officers can see it now." });
    setSending(false);
    if (!r.ok) return;
    setReport({ description: "", severity: "medium" });
    onSent();
  }
  return (
    <Card>
      <CardHeader title="Report an incident" description="Goes to the risk officers right away. Stick to facts." />
      <div className="space-y-3">
        <Textarea label="What happened" value={report.description} onChange={(e) => setReport({ ...report, description: e.target.value })} />
        <Select label="How serious" value={report.severity} onChange={(e) => setReport({ ...report, severity: e.target.value })}
          options={[{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }, { value: "critical", label: "Critical — someone needs help now" }]} />
        {report.severity === "critical" && <Alert type="error" title="If anyone is in danger, call 911 first." />}
        <Button onClick={() => void send()} loading={sending} disabled={!report.description.trim()}>Send report</Button>
      </div>
    </Card>
  );
}
