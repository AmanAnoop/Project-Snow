"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Input, Select } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import { formatCurrency, formatDate } from "@/lib/utils";

interface Obligation {
  id: string;
  kind: "fine" | "service_hours" | "education" | "probation" | "other";
  description: string;
  amount: number | null;
  hours: number | null;
  due_date: string | null;
  status: "open" | "done" | "waived";
}

const KIND_LABEL: Record<Obligation["kind"], string> = {
  fine: "Fine",
  service_hours: "Service hours",
  education: "Education",
  probation: "Probation",
  other: "Other",
};

const EMPTY = { kind: "education", description: "", amount: "", hours: "", dueDate: "" };

/** What a standards case requires of the member, tracked to completion. */
export function CaseObligations({ orgId, caseId, hasRespondent }: { orgId: string; caseId: string; hasRespondent: boolean }) {
  const [rows, setRows] = useState<Obligation[] | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch(`/api/standards/obligations?org_id=${orgId}&case_id=${caseId}`);
    setRows(r.ok ? await r.json() : []);
  }, [orgId, caseId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function add() {
    setSaving(true);
    const r = await mutate(
      "/api/standards/obligations",
      {
        method: "POST",
        body: {
          orgId,
          caseId,
          kind: form.kind,
          description: form.description,
          amount: form.amount ? Number(form.amount) : undefined,
          hours: form.hours ? Number(form.hours) : undefined,
          dueDate: form.dueDate || undefined,
        },
      },
      { success: form.kind === "fine" ? "Fine added to the member's dues" : "Obligation added" },
    );
    setSaving(false);
    if (r.ok) {
      setForm(EMPTY);
      void load();
    }
  }

  async function setStatus(id: string, status: Obligation["status"]) {
    const r = await mutate("/api/standards/obligations", { method: "PATCH", body: { orgId, id, status } });
    if (r.ok) void load();
  }

  return (
    <div>
      <p className="text-xs text-muted-foreground font-medium mb-2">Obligations</p>
      {rows === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground mb-2">None yet. When the last one is done, a resolved case closes itself.</p>
      ) : (
        <ul className="m-0 mb-3 list-none space-y-2 p-0">
          {rows.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-2 text-sm">
              <Badge label={KIND_LABEL[o.kind]} color="gray" />
              <span className={o.status !== "open" ? "line-through text-muted-foreground" : "text-foreground"}>
                {o.description}
                {o.amount ? ` · ${formatCurrency(Number(o.amount))}` : ""}
                {o.hours ? ` · ${o.hours} h` : ""}
                {o.due_date ? ` · due ${formatDate(o.due_date)}` : ""}
              </span>
              {o.kind === "fine" && o.status === "open" ? (
                <span className="text-xs text-muted-foreground">Completes when paid</span>
              ) : null}
              <span className="ml-auto flex gap-1">
                {o.status === "open" ? (
                  <>
                    {o.kind !== "fine" && <Button size="sm" variant="secondary" onClick={() => setStatus(o.id, "done")}>Done</Button>}
                    <Button size="sm" variant="ghost" onClick={() => setStatus(o.id, "waived")}>Waive</Button>
                  </>
                ) : (
                  <>
                    <Badge label={o.status} color={o.status === "done" ? "green" : "gray"} />
                    <Button size="sm" variant="ghost" onClick={() => setStatus(o.id, "open")}>Reopen</Button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="grid gap-2 sm:grid-cols-[140px_1fr]">
        <Select
          aria-label="Obligation type"
          value={form.kind}
          onChange={(e) => setForm({ ...form, kind: e.target.value })}
          options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))}
        />
        <Input aria-label="What is required" placeholder="What is required" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        {form.kind === "fine" && (
          <Input aria-label="Fine amount" type="number" min={0} placeholder="Amount ($)" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        )}
        {form.kind === "service_hours" && (
          <Input aria-label="Hours" type="number" min={0} placeholder="Hours" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} />
        )}
        <Input aria-label="Due date" type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
      </div>
      <Button
        size="sm"
        className="mt-2"
        loading={saving}
        disabled={!form.description.trim() || (form.kind === "fine" && (!form.amount || !hasRespondent))}
        title={form.kind === "fine" && !hasRespondent ? "Link the case to a member first" : undefined}
        onClick={add}
      >
        Add obligation
      </Button>
    </div>
  );
}
