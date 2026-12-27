"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Circle, FileText, Paperclip, ShieldCheck, Upload, Users } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, ErrorState, Skeleton, Tabs, Textarea } from "@/components/ui";
import { LocalTime } from "@/components/ui/local-time";
import { createClient } from "@/lib/supabase/client";
import { mutate } from "@/lib/client/mutate";
import { APPROVAL_ROLES, itemBlocker, type ProofKind } from "@/lib/risk-model";
import { formatCurrency } from "@/lib/utils";
import { canDebrief, eventPhase } from "@/lib/event-phase";
import { DayOfPanel, DebriefPanel } from "@/components/events/event-day-of";
import { RideChecklistLink } from "@/components/rides/ride-card";
import { TripFromEventButton } from "@/components/travel/trip-from-event-button";

interface Item {
  id: string;
  section: string;
  section_title: string;
  key: string;
  label: string;
  description: string | null;
  required: boolean;
  proof_kind: ProofKind;
  min_people: number;
  done: boolean;
  proof_url: string | null;
  proof_view_url?: string | null;
  proof_note: string | null;
  people: string[];
}

interface Hub {
  event: {
    id: string;
    org_id: string;
    title: string;
    starts_at: string;
    ends_at: string | null;
    expected_attendance: number | null;
    risk_approved: boolean | null;
    awaiting_risk_approval?: boolean;
  };
  role: string;
  canManage: boolean;
  checklist: null | {
    id: string;
    tier: "low" | "high" | null;
    approved: boolean;
    items: Item[];
    approvals: Array<{ approval_role: string; approved_by: string; approved_at: string }>;
    approvalsNeeded: string[];
    itemBlockers: string[];
  };
  people: Array<{ id: string; full_name: string; preferred_name: string | null }>;
  tasks: Array<{ id: string; title: string; status: string; due_date: string | null; assignee_name: string | null; assigned_position: string | null }>;
  forms: Array<{ id: string; title: string; type: string; description: string | null }>;
  budget: null | { id: string; label: string; total_budget: number; budget_lines: Array<{ id: string; category: string; type: string; budgeted: number; actual: number }> };
  reimbursements: Array<{ id: string; amount: number; status: string; category: string; description: string; submitted_by_name: string | null }>;
  trip: null | { id: string; name: string; start_date: string; end_date: string; status: string };
}

const APPROVAL_LABEL: Record<string, string> = { risk_manager: "Risk Chair", president: "President", advisor: "Advisor" };
const positionLabel = (k: string | null) => (k ? k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : null);

function ProofControl({
  item, orgId, checklistId, canManage, roster, onSaved,
}: {
  item: Item;
  orgId: string;
  checklistId: string;
  canManage: boolean;
  roster: Array<{ id: string; full_name: string }>;
  onSaved: () => void;
}) {
  const [note, setNote] = useState(item.proof_note ?? "");
  const [busy, setBusy] = useState(false);

  async function save(body: Record<string, unknown>) {
    setBusy(true);
    const r = await mutate("/api/risk/items", { method: "PATCH", body: { orgId, id: item.id, ...body } });
    setBusy(false);
    if (r.ok) onSaved();
  }

  async function upload(file: File) {
    setBusy(true);
    const supabase = createClient();
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `${orgId}/risk/${checklistId}/${item.key}-${Date.now()}-${safe}`;
    const { error } = await supabase.storage.from("documents").upload(path, file, { upsert: false });
    setBusy(false);
    if (error) {
      const { default: toast } = await import("react-hot-toast");
      toast.error(error.message);
      return;
    }
    await save({ proofUrl: `storage:documents/${path}`, done: true });
  }

  if (item.proof_kind === "file") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {item.proof_view_url ? (
          <a href={item.proof_view_url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-xs text-greek-700 underline">
            <Paperclip size={12} aria-hidden /> View proof
          </a>
        ) : (
          <span className="text-xs text-muted-foreground">No file yet</span>
        )}
        {canManage && (
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-md border border-border px-3 text-xs hover:bg-surface-1">
            <Upload size={12} aria-hidden /> {busy ? "Uploading…" : item.proof_url ? "Replace" : "Upload"}
            <input
              type="file"
              className="sr-only"
              accept="application/pdf,image/*"
              aria-label={`Upload proof for ${item.label}`}
              disabled={busy}
              onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
            />
          </label>
        )}
      </div>
    );
  }

  if (item.proof_kind === "note") {
    return canManage ? (
      <Textarea
        label="Details"
        rows={2}
        value={note}
        placeholder="Who, what, phone numbers…"
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note !== (item.proof_note ?? "") && save({ proofNote: note, done: note.trim().length > 0 })}
      />
    ) : (
      <p className="text-xs text-muted-foreground whitespace-pre-wrap">{item.proof_note || "No details yet"}</p>
    );
  }

  if (item.proof_kind === "people") {
    const chosen = new Set(item.people);
    const need = Math.max(1, item.min_people);
    return (
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">
          {chosen.size} of {need} named
        </p>
        {canManage ? (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={`People for ${item.label}`}>
            {roster.map((m) => {
              const on = chosen.has(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={busy}
                  aria-pressed={on}
                  onClick={() => {
                    const next = on ? item.people.filter((p) => p !== m.id) : [...item.people, m.id];
                    save({ people: next, done: next.length >= need });
                  }}
                  className={`min-h-11 rounded-full border px-3 text-xs ${on ? "border-greek-700 bg-greek-700 text-white" : "border-border bg-card text-foreground hover:border-greek-400"}`}
                >
                  {m.full_name}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    );
  }
  return null;
}

function RiskTab({ hub, reload }: { hub: Hub; reload: () => void }) {
  const [roster, setRoster] = useState<Array<{ id: string; full_name: string }>>([]);
  const c = hub.checklist;
  const orgId = hub.event.org_id;

  useEffect(() => {
    if (!hub.canManage) return;
    fetch(`/api/members?org_id=${encodeURIComponent(orgId)}&scope=roster`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: Array<{ id: string; full_name: string; membership_status?: string }>) =>
        setRoster(rows.filter((m) => m.membership_status !== "alumni").map((m) => ({ id: m.id, full_name: m.full_name }))),
      )
      .catch(() => setRoster([]));
  }, [hub.canManage, orgId]);

  if (!c) {
    return (
      <EmptyState
        icon={<ShieldCheck size={24} />}
        title="No risk checklist yet"
        description="Set up the event plan to get the risk checklist, tasks, forms and budget for this kind of event."
        action={hub.canManage ? <SetUpButton eventId={hub.event.id} onDone={reload} /> : undefined}
      />
    );
  }

  const sections = new Map<string, Item[]>();
  for (const i of c.items) sections.set(i.section_title, [...(sections.get(i.section_title) ?? []), i]);
  const given = new Set(c.approvals.map((a) => a.approval_role));
  const itemsLeft = c.itemBlockers;

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-semibold text-foreground">
              {c.approved ? "Approved" : itemsLeft.length > 0 ? `${itemsLeft.length} item${itemsLeft.length === 1 ? "" : "s"} left` : "Ready for approval"}
            </p>
            <p className="text-xs text-muted-foreground">
              {c.tier === "high" ? "High risk" : "Low risk"} · needs {c.approvalsNeeded.map((r) => APPROVAL_LABEL[r] ?? r).join(" and ")}
            </p>
          </div>
          <Badge label={c.approved ? "Approved" : "Not approved"} color={c.approved ? "green" : "yellow"} />
        </div>
        {!c.approved && itemsLeft.length > 0 && (
          <p className="mt-3 text-xs text-amber-700 dark:text-amber-300">Still needed: {itemsLeft.join(", ")}.</p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {c.approvalsNeeded.map((r) => {
            const mine = c.approvals.find((a) => a.approval_role === r);
            const mayGive = (APPROVAL_ROLES as Record<string, string[]>)[r]?.includes(hub.role);
            if (mine) {
              return (
                <span key={r} className="inline-flex items-center gap-2 text-xs">
                  <CheckCircle2 size={14} className="text-green-600" aria-hidden />
                  {APPROVAL_LABEL[r]} approved <LocalTime iso={mine.approved_at} style="day" />
                  {mayGive && (
                    <button
                      type="button"
                      className="underline text-muted-foreground"
                      onClick={async () => {
                        const res = await mutate("/api/risk/approvals", { method: "DELETE", body: { orgId, checklistId: c.id, approvalRole: r } }, { success: "Approval withdrawn" });
                        if (res.ok) reload();
                      }}
                    >
                      Withdraw
                    </button>
                  )}
                </span>
              );
            }
            return (
              <Button
                key={r}
                size="sm"
                disabled={!mayGive || itemsLeft.length > 0}
                title={!mayGive ? `Only the ${APPROVAL_LABEL[r]} can approve` : itemsLeft.length > 0 ? "Finish every required item first" : undefined}
                onClick={async () => {
                  const res = await mutate<{ approved: boolean }>(
                    "/api/risk/approvals",
                    { method: "POST", body: { orgId, checklistId: c.id, approvalRole: r } },
                  );
                  if (res.ok) {
                    const { default: toast } = await import("react-hot-toast");
                    toast.success(res.data.approved ? "Approved — the event is cleared" : `${APPROVAL_LABEL[r]} approval recorded`);
                    reload();
                  }
                }}
              >
                Approve as {APPROVAL_LABEL[r]}
              </Button>
            );
          })}
          {given.size === 0 && c.approvalsNeeded.length === 0 && <span className="text-xs text-muted-foreground">No approval needed.</span>}
        </div>
      </Card>

      {[...sections.entries()].map(([title, items]) => (
        <Card key={title}>
          <CardHeader title={title} />
          <ul className="m-0 list-none space-y-4 p-0">
            {items.map((i) => {
              const blocker = itemBlocker({ ...i, proof: i.proof_kind });
              return (
                <li key={i.id} className="flex items-start gap-3">
                  <button
                    type="button"
                    disabled={!hub.canManage}
                    aria-pressed={i.done}
                    aria-label={`${i.done ? "Uncheck" : "Check off"} ${i.label}`}
                    onClick={async () => {
                      const r = await mutate("/api/risk/items", { method: "PATCH", body: { orgId, id: i.id, done: !i.done } });
                      if (r.ok) reload();
                    }}
                    className="mt-0.5"
                  >
                    {i.done ? <CheckCircle2 size={18} className="text-green-600" /> : <Circle size={18} className="text-muted-foreground" />}
                  </button>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="text-sm font-medium text-foreground">
                      {i.label} {!i.required && <span className="text-xs font-normal text-muted-foreground">(optional)</span>}
                    </p>
                    {i.description && <p className="text-xs text-muted-foreground">{i.description}</p>}
                    <ProofControl item={i} orgId={orgId} checklistId={c.id} canManage={hub.canManage} roster={roster} onSaved={reload} />
                    {i.key === "transportation" && !i.done && <RideChecklistLink eventId={hub.event.id} />}
                    {blocker && i.required && <p className="text-xs text-amber-700 dark:text-amber-300">Needed: {blocker}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
    </div>
  );
}

function SetUpButton({ eventId, onDone }: { eventId: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        const r = await mutate<{ created: { tasks: number; items: number } }>(`/api/events/${eventId}/hub`, { method: "POST" });
        setBusy(false);
        if (r.ok) {
          const { default: toast } = await import("react-hot-toast");
          toast.success(`Event plan ready: ${r.data.created.items} risk items, ${r.data.created.tasks} tasks`);
          onDone();
        }
      }}
    >
      Set up event plan
    </Button>
  );
}

/** Everything attached to an event, in tabs: risk, tasks, forms, budget, trip. */
export function EventHub({ eventId }: { eventId: string }) {
  const [hub, setHub] = useState<Hub | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState("risk");

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await fetch(`/api/events/${eventId}/hub`);
      if (!r.ok) throw new Error(String(r.status));
      setHub(await r.json());
    } catch {
      setFailed(true);
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  const phase = hub ? eventPhase(hub.event.starts_at, hub.event.ends_at) : "before";
  // On the day, open on the day-of view.
  useEffect(() => {
    if (phase === "day_of") setTab((t) => (t === "risk" ? "dayof" : t));
  }, [phase]);

  const counts = useMemo(() => {
    if (!hub) return {};
    return {
      tasks: hub.tasks.filter((t) => t.status !== "done" && t.status !== "cancelled").length,
      forms: hub.forms.length,
    };
  }, [hub]);

  if (failed) return <ErrorState title="Couldn't load the event plan" onRetry={() => void load()} />;
  if (!hub) return <Skeleton className="h-48 w-full rounded-xl" />;

  const budgetLines = hub.budget?.budget_lines ?? [];
  const budgeted = budgetLines.filter((l) => l.type === "expense").reduce((s, l) => s + Number(l.budgeted ?? 0), 0);
  const spent = budgetLines.filter((l) => l.type === "expense").reduce((s, l) => s + Number(l.actual ?? 0), 0);
  const reimbursed = hub.reimbursements.filter((r) => r.status === "paid").reduce((s, r) => s + Number(r.amount), 0);

  return (
    <section aria-label="Event plan" className="space-y-4">
      <Tabs
        tabs={[
          ...(phase === "day_of" ? [{ id: "dayof", label: "Day of" }] : []),
          { id: "risk", label: "Risk" },
          { id: "tasks", label: "Tasks", count: counts.tasks },
          { id: "forms", label: "Forms", count: counts.forms },
          { id: "budget", label: "Budget & reimbursements" },
          ...(hub.trip ? [{ id: "trip", label: "Trip" }] : []),
          ...(hub.canManage && canDebrief(hub.event.starts_at) ? [{ id: "debrief", label: "Debrief" }] : []),
        ]}
        active={tab}
        onChange={setTab}
      />

      {!hub.trip && hub.canManage && (
        <div className="flex justify-end">
          <TripFromEventButton eventId={eventId} label="Create trip" />
        </div>
      )}

      {hub.event.awaiting_risk_approval && (
        <Alert type="warning" title="Held as a draft until the risk checklist is approved." description="Members can't see it or RSVP yet. High-risk events need the President's approval." />
      )}

      {tab === "dayof" && (
        <DayOfPanel
          eventId={eventId}
          orgId={hub.event.org_id}
          items={(hub.checklist?.items ?? []).map((i) => ({ key: i.key, label: i.label, proof_kind: i.proof_kind, proof_note: i.proof_note, people: i.people }))}
          people={hub.people}
          approved={Boolean(hub.checklist?.approved || hub.event.risk_approved)}
          canManage={hub.canManage}
        />
      )}

      {tab === "debrief" && <DebriefPanel eventId={eventId} expected={hub.event.expected_attendance} />}

      {tab === "risk" && <RiskTab hub={hub} reload={() => void load()} />}

      {tab === "tasks" && (
        hub.tasks.length === 0 ? (
          <EmptyState title="No tasks for this event" action={hub.canManage && !hub.checklist ? <SetUpButton eventId={eventId} onDone={() => void load()} /> : undefined} />
        ) : (
          <Card padding="none">
            <ul className="m-0 list-none divide-y divide-border p-0">
              {hub.tasks.map((t) => (
                <li key={t.id} className="flex items-center gap-3 px-4 py-3">
                  {t.status === "done" ? <CheckCircle2 size={16} className="text-green-600" aria-hidden /> : <Circle size={16} className="text-muted-foreground" aria-hidden />}
                  <div className="min-w-0 flex-1">
                    <p className={`text-sm font-medium ${t.status === "done" ? "line-through text-muted-foreground" : "text-foreground"}`}>{t.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {[t.assignee_name, positionLabel(t.assigned_position)].filter(Boolean).join(" · ") || "Unassigned"}
                      {t.due_date ? <> · due <LocalTime iso={t.due_date} style="day" /></> : null}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="border-t border-border px-4 py-2">
              <Link href="/tasks" className="inline-flex min-h-11 items-center text-xs text-greek-700 underline">Open the task board</Link>
            </div>
          </Card>
        )
      )}

      {tab === "forms" && (
        hub.forms.length === 0 ? (
          <EmptyState icon={<FileText size={24} />} title="No forms for this event" />
        ) : (
          <Card padding="none">
            <ul className="m-0 list-none divide-y divide-border p-0">
              {hub.forms.map((f) => (
                <li key={f.id} className="px-4 py-3">
                  <Link href={`/forms/${f.id}/fill`} className="text-sm font-medium text-foreground underline-offset-4 hover:underline">{f.title}</Link>
                  {f.description && <p className="text-xs text-muted-foreground">{f.description}</p>}
                </li>
              ))}
            </ul>
          </Card>
        )
      )}

      {tab === "budget" && (
        <div className="space-y-4">
          {!hub.budget ? (
            <EmptyState title="No budget set" description="Set up the event plan to get a starting budget." />
          ) : (
            <Card>
              <CardHeader title={hub.budget.label} description={`${formatCurrency(spent)} spent of ${formatCurrency(budgeted)} planned`} />
              <div className="ds-table-wrap">
                <table className="ds-table">
                  <thead><tr><th>Line</th><th>Planned</th><th>Actual</th></tr></thead>
                  <tbody>
                    {budgetLines.map((l) => (
                      <tr key={l.id}>
                        <td>{l.category}{l.type === "income" ? " (income)" : ""}</td>
                        <td>{formatCurrency(Number(l.budgeted ?? 0))}</td>
                        <td>{formatCurrency(Number(l.actual ?? 0))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          <Card>
            <CardHeader title="Reimbursements" description={hub.reimbursements.length ? `${formatCurrency(reimbursed)} paid` : undefined} />
            {hub.reimbursements.length === 0 ? (
              <p className="text-sm text-muted-foreground">None for this event yet.</p>
            ) : (
              <ul className="m-0 list-none space-y-2 p-0">
                {hub.reimbursements.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate">{r.description} <span className="text-xs text-muted-foreground">· {r.submitted_by_name ?? "Member"}</span></span>
                    <span className="flex items-center gap-2">
                      {formatCurrency(Number(r.amount))}
                      <Badge label={r.status.replace(/_/g, " ")} color={r.status === "paid" ? "green" : r.status === "rejected" ? "red" : "yellow"} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {tab === "trip" && hub.trip && (
        <Card>
          <CardHeader title={hub.trip.name} icon={<Users size={16} />} />
          <p className="text-sm text-muted-foreground">
            <LocalTime iso={hub.trip.start_date} style="day" /> – <LocalTime iso={hub.trip.end_date} style="day" /> · {hub.trip.status}
          </p>
          <Link href={`/travel/${hub.trip.id}`} className="mt-2 inline-block text-xs text-greek-700 underline">Open trip</Link>
        </Card>
      )}

      {!hub.canManage && hub.checklist && !hub.checklist.approved && (
        <Alert type="info" title="This event is still waiting for risk approval." />
      )}
    </section>
  );
}
