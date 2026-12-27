"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { mutate } from "@/lib/client/mutate";
import { useState, useEffect, useCallback } from "react";
import { AlertTriangle, Calendar, CheckCircle2, Plus, Shield } from "lucide-react";
import toast from "react-hot-toast";
import { usePermissions } from "@/hooks/use-permissions";
import { useOrg } from "@/hooks/use-org";
import {
  Alert, Badge, Button, Card, CardHeader, Select,
  EmptyState, ErrorState, OutOfDate, Modal, PageHeader, ProgressBar, StatCard,
} from "@/components/ui";
import { formatDate } from "@/lib/utils";
import {
  RISK_CHECKLIST_ITEMS,
  riskLabel,
  riskApprovalBlockers,
} from "@/lib/risk-config";

interface RiskChecklist {
  id: string;
  org_id: string;
  event_id: string | null;
  alcohol_policy: boolean;
  sober_monitors_assigned: boolean;
  guest_ratio_checked: boolean;
  venue_contract_uploaded: boolean;
  transportation_plan: boolean;
  security_plan: boolean;
  emergency_plan: boolean;
  food_water_plan: boolean;
  risk_score: number | null;
  approved: boolean;
  notes: string | null;
  metadata?: Record<string, unknown> | null;
  template_model?: boolean;
  tier?: "low" | "high" | null;
  created_at: string;
}

export default function RiskPage() {
  const { can, loading: permLoading } = usePermissions();
  const [checklists, setChecklists] = useState<RiskChecklist[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [incidentsMissing, setIncidentsMissing] = useState(false);
  const { orgId } = useOrg();
  const [planOpen, setPlanOpen] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const router = useRouter();
  const [events, setEvents] = useState<Array<{ id: string; title: string; starts_at: string; alcohol?: boolean | null }>>([]);
  const [selectedEventId, setSelectedEventId] = useState("");
  const [incidents, setIncidents] = useState<Array<Record<string, unknown>>>([]);
  const [incidentOpen, setIncidentOpen] = useState(false);
  const [incidentForm, setIncidentForm] = useState({
    description: "",
    severity: "medium",
    isAnonymous: false,
    reportType: "general",
    involvedParties: "",
  });

  const load = useCallback(async (oid: string) => {
    setLoading(true);
    setFailed(false);
    // An empty list here must mean there is nothing, so a list that didn't load says so.
    const missing = () => null;
    // A plain "not for you" isn't a failure: there is nothing to show this person.
    const list = (r: Response) => (r.ok ? r.json() : r.status === 403 ? [] : missing());
    const [ckRes, evRes, incRes] = await Promise.all([
      fetch(`/api/risk/checklists?org_id=${encodeURIComponent(oid)}`).then(list).catch(missing),
      fetch(`/api/events?org_id=${encodeURIComponent(oid)}`).then(async (r) => {
        if (r.status === 403) return { data: [] };
        if (!r.ok) throw new Error(String(r.status));
        const all = (await r.json()) as Array<{ id: string; title: string; starts_at: string }>;
        const now = new Date().toISOString();
        return {
          data: all
            .filter((e) => new Date(e.starts_at) >= new Date(now))
            .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime())
            .slice(0, 20),
        };
      }).catch(() => { toast.error("The events didn't load, so you can't pick one yet."); return { data: [] }; }),
      fetch(`/api/incidents?org_id=${oid}`).then(list).catch(missing),
    ]);
    setFailed(!Array.isArray(ckRes));
    if (Array.isArray(ckRes)) setChecklists(ckRes as RiskChecklist[]);
    setEvents((evRes.data ?? []) as Array<{ id: string; title: string; starts_at: string }>);
    setIncidentsMissing(!Array.isArray(incRes));
    if (Array.isArray(incRes)) setIncidents(incRes);
    setLoading(false);
  }, []);

  function exportIncidents() {
    if (!orgId) return;
    window.open(`/api/incidents/export?org_id=${encodeURIComponent(orgId)}`, "_blank");
    toast.success("Downloading incident report CSV");
  }

  async function fileIncident() {
    if (!orgId || !incidentForm.description.trim()) return;
    const res = await fetch("/api/incidents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        description: incidentForm.description,
        severity: incidentForm.severity,
        isAnonymous: incidentForm.isAnonymous,
        reportType: incidentForm.reportType,
        involvedParties: incidentForm.involvedParties || null,
      }),
    });
    if (!res.ok) {
      toast.error((await res.json()).error ?? "Failed to file report");
      return;
    }
    toast.success("Incident report filed");
    setIncidentOpen(false);
    setIncidentForm({ description: "", severity: "medium", isAnonymous: false, reportType: "general", involvedParties: "" });
    load(orgId);
  }

  useEffect(() => {
    if (orgId) load(orgId);
  }, [orgId, load]);



  // Builds (or tops up) the event's plan, then opens the event's Risk tab.
  async function setUpEventPlan() {
    if (!selectedEventId) return;
    setPlanBusy(true);
    const r = await mutate(`/api/events/${selectedEventId}/hub`, { method: "POST" });
    setPlanBusy(false);
    if (r.ok) router.push(`/events/${selectedEventId}`);
  }

  // A checklist without an event is approved from the event it belongs to.
  async function attachToEvent(checklistId: string, eventId: string) {
    if (!orgId || !eventId) return;
    const r = await mutate("/api/risk/checklists", { method: "PATCH", body: { id: checklistId, orgId, eventId } }, { success: "Attached. Approve it from the event page." });
    if (r.ok) setChecklists((prev) => prev.map((c) => (c.id === checklistId ? { ...c, event_id: eventId } : c)));
  }

  // Opens a standards case from an incident; the incident is marked referred.
  async function referIncident(inc: Record<string, unknown>) {
    if (!orgId) return;
    const r = await mutate(
      "/api/standards/cases",
      {
        method: "POST",
        body: {
          orgId,
          caseType: "conduct",
          description: `From incident report (${formatDate(String(inc.created_at))}): ${String(inc.description)}`,
          incidentReportId: String(inc.id),
        },
      },
      { success: "Standards case opened" },
    );
    if (r.ok) setIncidents((prev) => prev.map((x) => (x.id === inc.id ? { ...x, status: "referred" } : x)));
  }

  async function approveChecklist(id: string) {
    if (!orgId) return;
    const res = await fetch("/api/risk/checklists", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, orgId, approved: true }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(body.error ?? "Failed to approve");
      return;
    }
    setChecklists((prev) => prev.map((c) => (c.id === id ? { ...c, approved: true } : c)));
    toast.success("Checklist approved");
  }

  const approved = checklists.filter((c) => c.approved).length;
  const pending = checklists.filter((c) => !c.approved).length;

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Risk Management"
        description="Event risk checklists, incident reports, and approval workflows"
        action={
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setPlanOpen(true)} disabled={permLoading || !can("manage_incidents")}>
            Event checklist
          </Button>
        }
      />
      <OutOfDate what="This page" show={(failed && checklists.length > 0) || (incidentsMissing && incidents.length > 0)} onRetry={() => { void (orgId && load(orgId)); }} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard title="Total checklists" value={checklists.length} icon={<Shield size={18} />} />
        <StatCard title="Approved" value={approved} deltaType="up" icon={<CheckCircle2 size={18} />} />
        <StatCard title="Pending approval" value={pending} deltaType={pending > 0 ? "down" : "neutral"} icon={<AlertTriangle size={18} />} />
        <StatCard title="High risk events" value={checklists.filter((c) => (c.risk_score ?? 0) < 60).length} icon={<AlertTriangle size={18} />} />
      </div>

      {events.length > 0 && (
        <Card>
          <CardHeader
            title="Live event dashboard"
            description="Upcoming events — link checklists before doors open"
            icon={<Calendar size={16} />}
          />
          <div className="space-y-2">
            {events.slice(0, 6).map((ev) => {
              const linked = checklists.find((c) => c.event_id === ev.id);
              const score = linked?.risk_score ?? 0;
              const { label, color } = riskLabel(score);
              return (
                <div key={ev.id} className="flex items-center justify-between gap-3 p-3 rounded-lg border border-border">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{ev.title}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(ev.starts_at)}</p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {linked ? (
                      <>
                        <Badge label={label} color={color} />
                        <Badge label={linked.approved ? "Approved" : "Pending"} color={linked.approved ? "green" : "yellow"} />
                      </>
                    ) : (
                      <Badge label="No checklist" color="red" />
                    )}
                    <Button size="sm" variant="secondary" onClick={() => { setSelectedEventId(ev.id); setPlanOpen(true); }}>
                      {linked ? "Open" : "Add checklist"}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {pending > 0 && (
        <Alert type="warning" title={`${pending} risk checklist${pending > 1 ? "s" : ""} pending approval`} description="Review and approve before the event." />
      )}

      {loading ? (
        <div className="space-y-3">{[1,2,3].map((i) => <Card key={i} className="h-24 animate-pulse bg-surface-2 border-0">&nbsp;</Card>)}</div>
      ) : failed && checklists.length === 0 ? (
        <ErrorState title="The risk checklists didn't load" onRetry={() => { void (orgId && load(orgId)); }} />
      ) : checklists.length === 0 ? (
        <EmptyState
          icon={<Shield size={24} />}
          title="No risk checklists"
          description="Create a risk checklist before your next social event."
          action={<Button size="sm" icon={<Plus size={14} />} onClick={() => setPlanOpen(true)} disabled={permLoading || !can("manage_incidents")}>Create checklist</Button>}
        />
      ) : (
        <div className="space-y-3">
          {checklists.map((c) => {
            const score = c.risk_score ?? 0;
            const { label, color } = riskLabel(score);
            const blockers = riskApprovalBlockers(
              c as unknown as Record<string, unknown>,
              events.find((e) => e.id === c.event_id) ?? null,
            );
            const items = RISK_CHECKLIST_ITEMS.map((item) => ({
              ...item,
              checked: Boolean(c[item.key as keyof RiskChecklist]),
            }));
            return (
              <Card key={c.id}>
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div>
                    <p className="font-semibold text-sm text-foreground">Risk checklist · {formatDate(c.created_at)}</p>
                    {c.notes && <p className="text-xs text-muted-foreground mt-0.5">{c.notes}</p>}
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Badge label={label} color={color} />
                    {c.approved
                      ? <Badge label="Approved" color="green" dot />
                      : c.template_model && c.event_id ? (
                        <Link href={`/events/${c.event_id}`} className="text-xs font-medium text-greek-700 underline">
                          Open checklist & approvals
                        </Link>
                      ) : c.template_model && !c.event_id ? (
                        <Select
                          aria-label="Attach this checklist to an event"
                          value=""
                          onChange={(e) => attachToEvent(c.id, e.target.value)}
                          options={[{ value: "", label: "Attach to event…" }, ...events.map((e) => ({ value: e.id, label: e.title }))]}
                        />
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => approveChecklist(c.id)}
                          disabled={blockers.length > 0}
                          title={blockers.length > 0 ? `Still needed: ${blockers.join(", ")}` : undefined}
                        >
                          Approve
                        </Button>
                      )
                    }
                  </div>
                </div>
                {!c.approved && !c.template_model && blockers.length > 0 && (
                  <p className="text-xs text-amber-700 dark:text-amber-300 mb-2">
                    Can&apos;t approve yet. Still needed: {blockers.join(", ")}.
                  </p>
                )}
                <ProgressBar value={score} color={color} size="md" label={`${score}% complete`} />
                <div className="mt-3 grid grid-cols-2 gap-1.5">
                  {items.map((item) => (
                    <div key={item.key} className="flex items-center gap-1.5 text-xs">
                      {item.checked
                        ? <CheckCircle2 size={13} className="text-green-500 flex-shrink-0" />
                        : <AlertTriangle size={13} className="text-yellow-500 flex-shrink-0" />
                      }
                      <span className={item.checked ? "text-muted-foreground line-through" : "text-foreground"}>{item.label}</span>
                    </div>
                  ))}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Card>
        <CardHeader
          title="Incident reports"
          description="File and track risk incidents"
          icon={<AlertTriangle size={16} />}
          action={
            <div className="flex flex-wrap gap-2">
              {incidents.length > 0 && can("manage_incidents") && (
                <Button size="sm" variant="secondary" onClick={exportIncidents}>
                  Export CSV
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => setIncidentOpen(true)}>
                File report
              </Button>
            </div>
          }
        />
        {incidentsMissing && incidents.length === 0 ? (
          <ErrorState title="The incident reports didn't load" onRetry={() => { void (orgId && load(orgId)); }} />
        ) : incidents.length === 0 ? (
          <p className="text-sm text-muted-foreground">No incidents filed yet.</p>
        ) : (
          <div className="space-y-2">
            {incidents.slice(0, 8).map((inc) => (
              <div key={String(inc.id)} className="p-3 border border-border rounded-lg">
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <Badge label={String(inc.severity)} color={inc.severity === "critical" ? "red" : inc.severity === "high" ? "orange" : "yellow"} />
                  <Badge label={String(inc.status)} color="gray" />
                  {Boolean(inc.is_anonymous) && <Badge label="Anonymous" color="blue" />}
                </div>
                <p className="text-sm line-clamp-2">{String(inc.description)}</p>
                <div className="flex items-center justify-between gap-2 mt-1">
                  <p className="text-xs text-muted-foreground">{formatDate(String(inc.created_at))}</p>
                  {can("manage_incidents") && inc.status !== "referred" && inc.status !== "resolved" && (
                    <Button size="sm" variant="ghost" onClick={() => referIncident(inc)}>Refer to standards</Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal
        open={incidentOpen}
        onClose={() => setIncidentOpen(false)}
        title="File incident report"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setIncidentOpen(false)}>Cancel</Button>
            <Button onClick={fileIncident}>Submit report</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">Report type</label>
            <select
              className="h-9 rounded-lg border border-border bg-background px-3 text-sm"
              value={incidentForm.reportType}
              onChange={(e) => setIncidentForm({ ...incidentForm, reportType: e.target.value })}
            >
              <option value="general">General incident</option>
              <option value="anonymous">Anonymous report</option>
              <option value="standards_referral">Standards referral</option>
            </select>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={incidentForm.isAnonymous || incidentForm.reportType === "anonymous"}
              onChange={(e) => setIncidentForm({ ...incidentForm, isAnonymous: e.target.checked })}
              disabled={incidentForm.reportType === "anonymous"}
            />
            <span className="text-sm">Submit anonymously</span>
          </label>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">Severity</label>
            <select
              className="h-9 rounded-lg border border-border bg-background px-3 text-sm"
              value={incidentForm.severity}
              onChange={(e) => setIncidentForm({ ...incidentForm, severity: e.target.value })}
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="critical">Critical</option>
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">Description *</label>
            <textarea
              className="min-h-[100px] w-full rounded-lg border border-border bg-background px-3 py-2 text-sm resize-none"
              value={incidentForm.description}
              onChange={(e) => setIncidentForm({ ...incidentForm, description: e.target.value })}
              placeholder="Describe what happened..."
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">Involved parties (optional)</label>
            <textarea
              className="min-h-[60px] w-full rounded-lg border border-border bg-background px-3 py-2 text-sm resize-none"
              value={incidentForm.involvedParties}
              onChange={(e) => setIncidentForm({ ...incidentForm, involvedParties: e.target.value })}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        title="Risk checklist for an event"
        description="Checklists belong to events: pick one and its checklist is built from what the event involves (alcohol, guests, off campus)."
        footer={
          <>
            <Button variant="secondary" onClick={() => setPlanOpen(false)}>Cancel</Button>
            <Button onClick={setUpEventPlan} loading={planBusy} disabled={!selectedEventId} icon={<Shield size={14} />}>Open checklist</Button>
          </>
        }
      >
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">Create the event first; its risk checklist is set up automatically.</p>
        ) : (
          <Select
            label="Event"
            value={selectedEventId}
            onChange={(e) => setSelectedEventId(e.target.value)}
            options={[{ value: "", label: "Choose an event…" }, ...events.map((e) => ({ value: e.id, label: `${e.title} · ${formatDate(e.starts_at)}` }))]}
          />
        )}
      </Modal>
    </div>
  );
}
