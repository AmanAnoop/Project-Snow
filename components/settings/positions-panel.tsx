"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil, Plus, UserMinus } from "lucide-react";
import {
  Badge, Button, EmptyState, ErrorState, Input, Modal, Section, Select, Skeleton, Textarea,
} from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import { formatInZone } from "@/lib/datetime";
import { useOrg } from "@/hooks/use-org";
import type { PositionWithHolders } from "@/lib/positions-db";

interface RosterOption {
  id: string;
  name: string;
}

/**
 * Settings → Positions: who holds each seat. Role-based seats (President,
 * Treasurer…) follow the Members tab; admins add their own seats ("House
 * Manager"), rename any seat, and hand custom seats to a member.
 */
export function PositionsPanel({ isAdmin }: { isAdmin: boolean }) {
  const { orgId, orgTimeZone } = useOrg();
  const [positions, setPositions] = useState<PositionWithHolders[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [roster, setRoster] = useState<RosterOption[]>([]);

  const [addOpen, setAddOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [renaming, setRenaming] = useState<PositionWithHolders | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [renameDescription, setRenameDescription] = useState("");
  const [assigning, setAssigning] = useState<PositionWithHolders | null>(null);
  const [assignMember, setAssignMember] = useState("");
  const [assignReplace, setAssignReplace] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!orgId) return;
    setFailed(false);
    try {
      const res = await fetch(`/api/positions?org_id=${encodeURIComponent(orgId)}`);
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { positions: PositionWithHolders[] };
      setPositions(data.positions ?? []);
    } catch {
      setFailed(true);
    }
  }, [orgId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!orgId || !isAdmin) return;
    fetch(`/api/members?org_id=${encodeURIComponent(orgId)}&scope=roster`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: Array<{ id: string; full_name: string; preferred_name?: string | null; user_id?: string | null }>) => {
        setRoster(
          rows
            .filter((m) => m.user_id)
            .map((m) => ({ id: m.id, name: m.preferred_name ? `${m.preferred_name} (${m.full_name})` : m.full_name })),
        );
      })
      .catch(() => setRoster([]));
  }, [orgId, isAdmin]);

  async function addPosition() {
    if (!orgId || !newTitle.trim()) return;
    setBusy(true);
    const r = await mutate("/api/positions", {
      method: "POST",
      body: { orgId, title: newTitle.trim(), description: newDescription.trim() || null },
    }, { success: "Position added" });
    setBusy(false);
    if (!r.ok) return;
    setAddOpen(false);
    setNewTitle("");
    setNewDescription("");
    void load();
  }

  async function saveRename() {
    if (!orgId || !renaming || !renameTitle.trim()) return;
    setBusy(true);
    const r = await mutate("/api/positions", {
      method: "PATCH",
      body: { orgId, positionId: renaming.id, title: renameTitle.trim(), description: renameDescription.trim() || null },
    }, { success: "Position updated" });
    setBusy(false);
    if (!r.ok) return;
    setRenaming(null);
    void load();
  }

  async function saveAssign() {
    if (!orgId || !assigning || !assignMember) return;
    setBusy(true);
    const r = await mutate("/api/positions/holders", {
      method: "POST",
      body: { orgId, positionId: assigning.id, memberId: assignMember, replace: assignReplace },
    }, { success: `${assigning.title} assigned. Open tasks for this position move to them.` });
    setBusy(false);
    if (!r.ok) return;
    setAssigning(null);
    setAssignMember("");
    void load();
  }

  async function endTerm(position: PositionWithHolders, holderId: string, name: string) {
    if (!orgId) return;
    if (!confirm(`End ${name}'s term as ${position.title} today?`)) return;
    const r = await mutate("/api/positions/holders", {
      method: "DELETE",
      body: { orgId, holderId },
    }, { success: "Term ended" });
    if (r.ok) void load();
  }

  if (failed) return <ErrorState title="Couldn't load positions" onRetry={() => void load()} />;
  if (positions === null) {
    return (
      <div className="space-y-2" aria-busy="true" aria-label="Loading positions">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-full" />)}
      </div>
    );
  }

  return (
    <div className="ds-page-stack max-w-3xl">
      <Section
        title="Positions"
        count={positions.length}
        action={isAdmin ? (
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setAddOpen(true)}>Add position</Button>
        ) : undefined}
      >
        <p className="py-3 text-[13px] text-muted">
          Tasks can be assigned to a position. They go to whoever holds it and move to the next
          person when it changes hands. Positions named after a role follow the Members tab.
        </p>
        {positions.length === 0 ? (
          <EmptyState
            title="No positions yet"
            description="Give members officer roles on the Members tab, or add a position here."
          />
        ) : (
          <ul className="m-0 list-none divide-y divide-border p-0">
            {positions.map((p) => (
              <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                    {p.title}
                    {p.role_backed ? <Badge label="Follows role" color="gray" /> : <Badge label="Custom" color="blue" />}
                  </p>
                  {p.description && <p className="mt-0.5 text-xs text-muted">{p.description}</p>}
                  {p.holders.length === 0 ? (
                    <p className="mt-1 text-[13px] text-tertiary">Vacant</p>
                  ) : (
                    <ul className="m-0 mt-1 list-none space-y-1 p-0">
                      {p.holders.map((h) => (
                        <li key={h.id} className="flex items-center gap-2 text-[13px] text-foreground">
                          <span>{h.name}</span>
                          {h.starts_on && (
                            <span className="text-xs text-tertiary">since {formatInZone(h.starts_on, "date", orgTimeZone)}</span>
                          )}
                          {isAdmin && !p.role_backed && (
                            <button
                              type="button"
                              aria-label={`End ${h.name}'s term as ${p.title}`}
                              className="rounded p-1 text-muted hover:bg-bg-subtle hover:text-foreground"
                              onClick={() => void endTerm(p, h.id, h.name)}
                            >
                              <UserMinus size={14} />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {isAdmin && (
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      aria-label={`Rename ${p.title}`}
                      className="rounded p-2 text-muted hover:bg-bg-subtle hover:text-foreground"
                      onClick={() => { setRenaming(p); setRenameTitle(p.title); setRenameDescription(p.description ?? ""); }}
                    >
                      <Pencil size={14} />
                    </button>
                    {!p.role_backed && (
                      <Button size="sm" variant="secondary" onClick={() => { setAssigning(p); setAssignMember(""); setAssignReplace(true); }}>
                        {p.holders.length ? "Change holder" : "Assign"}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add position"
        description="For seats that aren't a role, like House Manager or Scholarship Chair."
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button onClick={() => void addPosition()} disabled={busy || newTitle.trim().length < 2}>Add</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input label="Title" required placeholder="House Manager" value={newTitle} maxLength={80} onChange={(e) => setNewTitle(e.target.value)} />
          <Textarea label="What they do (optional)" value={newDescription} maxLength={300} onChange={(e) => setNewDescription(e.target.value)} />
        </div>
      </Modal>

      <Modal
        open={Boolean(renaming)}
        onClose={() => setRenaming(null)}
        title="Rename position"
        description="Tasks assigned to this position keep pointing at it."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRenaming(null)}>Cancel</Button>
            <Button onClick={() => void saveRename()} disabled={busy || renameTitle.trim().length < 2}>Save</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input label="Title" required value={renameTitle} maxLength={80} onChange={(e) => setRenameTitle(e.target.value)} />
          <Textarea label="What they do (optional)" value={renameDescription} maxLength={300} onChange={(e) => setRenameDescription(e.target.value)} />
        </div>
      </Modal>

      <Modal
        open={Boolean(assigning)}
        onClose={() => setAssigning(null)}
        title={assigning ? `Assign ${assigning.title}` : "Assign"}
        description="Open tasks for this position move to the new holder."
        footer={
          <>
            <Button variant="secondary" onClick={() => setAssigning(null)}>Cancel</Button>
            <Button onClick={() => void saveAssign()} disabled={busy || !assignMember}>Assign</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Member"
            value={assignMember}
            onChange={(e) => setAssignMember(e.target.value)}
            placeholder="Choose a member"
            options={roster.map((m) => ({ value: m.id, label: m.name }))}
          />
          {roster.length === 0 && (
            <p className="text-xs text-muted">Only members who have joined TouseOS can hold a position.</p>
          )}
          {assigning && assigning.holders.length > 0 && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={assignReplace} onChange={(e) => setAssignReplace(e.target.checked)} />
              End {assigning.holders.map((h) => h.name).join(", ")}&apos;s term today
            </label>
          )}
        </div>
      </Modal>
    </div>
  );
}
