"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { Copy } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Input, PageHeader, Select, useConfirm } from "@/components/ui";
import { useOrg } from "@/hooks/use-org";

interface Seat { id: string; key: string; title: string }
interface Holder { position_id: string; user_id: string }
interface Member { user_id: string; full_name: string }
interface Handoff {
  id: string; position_id: string; from_user_id: string | null; to_user_id: string;
  effective_on: string; status: "scheduled" | "done" | "cancelled" | "failed";
  result: { tasks_moved?: number; reason?: string } | null;
}
interface Invite {
  id: string; position_id: string; email: string; expires_at: string;
  accepted_at: string | null; revoked_at: string | null;
}

const today = () => new Date().toLocaleDateString("en-CA");

/** Officer invites and handoff night, for the president and owners. */
export default function SeatsPage() {
  const { orgId, role, loading: orgLoading } = useOrg();
  const confirm = useConfirm();
  const allowed = role === "owner" || role === "president";

  const [seats, setSeats] = useState<Seat[]>([]);
  const [holders, setHolders] = useState<Holder[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [handoffs, setHandoffs] = useState<Handoff[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [inviteSeat, setInviteSeat] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const [handoffSeat, setHandoffSeat] = useState("");
  const [handoffTo, setHandoffTo] = useState("");
  const [handoffDate, setHandoffDate] = useState(today());
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (oid: string) => {
    setLoadError(null);
    const [h, i] = await Promise.all([
      fetch(`/api/org/handoffs?org_id=${encodeURIComponent(oid)}`),
      fetch(`/api/org/officer-invites?org_id=${encodeURIComponent(oid)}`),
    ]);
    const hd = await h.json().catch(() => ({}));
    const id = await i.json().catch(() => ({}));
    if (!h.ok || !i.ok) { setLoadError(hd.error ?? id.error ?? "Could not load seats."); return; }
    setSeats(hd.seats ?? []);
    setHolders(hd.holders ?? []);
    setMembers(hd.members ?? []);
    setHandoffs(hd.handoffs ?? []);
    setInvites(id.invites ?? []);
  }, []);

  useEffect(() => { if (orgId && allowed) void load(orgId); }, [orgId, allowed, load]);

  const nameOf = useMemo(() => {
    const map = new Map(members.map((m) => [m.user_id, m.full_name]));
    return (id: string | null) => (id ? map.get(id) ?? "A former member" : "Nobody");
  }, [members]);
  const seatTitle = (id: string) => seats.find((s) => s.id === id)?.title ?? "Seat";
  const holderOf = (seatId: string) => holders.filter((h) => h.position_id === seatId).map((h) => nameOf(h.user_id)).join(", ") || "Open";
  const seatOptions = [{ value: "", label: "Choose a seat" }, ...seats.map((s) => ({ value: s.id, label: s.title }))];

  async function sendInvite() {
    if (!orgId) return;
    setSending(true);
    const res = await fetch("/api/org/officer-invites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, positionId: inviteSeat, email: inviteEmail }),
    });
    setSending(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(data.error ?? "Could not create the invite."); return; }
    setInviteLink(data.link);
    setInviteEmail("");
    toast.success(`Invite for ${data.seatTitle} is ready. Copy the link and send it to ${data.email}.`);
    void load(orgId);
  }

  async function revoke(id: string) {
    if (!orgId) return;
    const res = await fetch(`/api/org/officer-invites?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) { toast.error("Could not take the invite back."); return; }
    toast.success("Invite taken back. The link no longer works.");
    void load(orgId);
  }

  async function confirmHandoff() {
    if (!orgId) return;
    const isToday = handoffDate <= today();
    const ok = await confirm({
      title: `Hand off ${seatTitle(handoffSeat)}?`,
      description: `${nameOf(handoffTo)} takes the seat, its open tasks and the officer binder ${isToday ? "now" : `on ${handoffDate}`}. ${holderOf(handoffSeat) === "Open" ? "" : `${holderOf(handoffSeat)} loses this seat's access.`}`,
      confirmLabel: isToday ? "Hand off now" : "Schedule handoff",
    });
    if (!ok) return;
    setSaving(true);
    const res = await fetch("/api/org/handoffs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, positionId: handoffSeat, toUserId: handoffTo, effectiveOn: handoffDate }),
    });
    setSaving(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(data.error ?? "Could not save the handoff."); return; }
    toast.success(data.ran ? `Done. ${data.result?.tasks_moved ?? 0} open tasks moved.` : `Scheduled for ${handoffDate}.`);
    setHandoffSeat("");
    setHandoffTo("");
    void load(orgId);
  }

  async function cancelHandoff(id: string) {
    if (!orgId) return;
    const res = await fetch(`/api/org/handoffs?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) { toast.error("Could not cancel the handoff."); return; }
    toast.success("Handoff cancelled");
    void load(orgId);
  }

  if (orgLoading) return null;
  if (!allowed) {
    return (
      <div className="ds-page-stack">
        <PageHeader title="Seats and handoffs" />
        <Alert type="warning" title="Only the president or an owner can give seats" description="Ask your president if a seat should change." />
      </div>
    );
  }

  return (
    <div className="ds-page-stack">
      <PageHeader title="Seats and handoffs" description="Invite one person to one seat, or hand seats to the next officers." />
      {loadError && <Alert type="error" title="Could not load seats" description={loadError} />}

      <Card>
        <CardHeader title="Invite an officer" description="The link works once, for that email only, for 7 days." />
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Select label="Seat" value={inviteSeat} onChange={(e) => setInviteSeat(e.target.value)} options={seatOptions} />
          <Input label="Their email" type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
          <Button onClick={sendInvite} loading={sending} disabled={!inviteSeat || !inviteEmail.includes("@")}>Create invite</Button>
        </div>
        {inviteLink && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border p-2">
            <span className="min-w-0 flex-1 break-all font-mono text-xs">{inviteLink}</span>
            <Button size="sm" variant="secondary" icon={<Copy size={14} />} onClick={async () => { await navigator.clipboard.writeText(inviteLink); toast.success("Link copied"); }}>Copy link</Button>
          </div>
        )}
        {invites.length > 0 && (
          <ul className="mt-4 space-y-2">
            {invites.slice(0, 10).map((inv) => {
              const state = inv.accepted_at ? "Accepted" : inv.revoked_at ? "Taken back" : new Date(inv.expires_at) < new Date() ? "Expired" : "Waiting";
              return (
                <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>{seatTitle(inv.position_id)} · <span className="text-muted-foreground">{inv.email}</span></span>
                  <span className="flex items-center gap-2">
                    <Badge label={state} color={state === "Accepted" ? "green" : state === "Waiting" ? "yellow" : "gray"} />
                    {state === "Waiting" && <Button size="sm" variant="ghost" onClick={() => revoke(inv.id)}>Take back</Button>}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="Hand off a seat" description="The next person gets the seat, its open tasks and the officer binder on the date you pick." />
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
          <Select label="Seat" value={handoffSeat} onChange={(e) => setHandoffSeat(e.target.value)} options={seatOptions} />
          <Select
            label="Next person"
            value={handoffTo}
            onChange={(e) => setHandoffTo(e.target.value)}
            options={[{ value: "", label: "Choose a member" }, ...members.map((m) => ({ value: m.user_id, label: m.full_name }))]}
          />
          <Input label="Date" type="date" min={today()} value={handoffDate} onChange={(e) => setHandoffDate(e.target.value)} />
          <Button onClick={confirmHandoff} loading={saving} disabled={!handoffSeat || !handoffTo || !handoffDate}>Confirm</Button>
        </div>
        {handoffSeat && <p className="mt-2 text-sm text-muted-foreground">Now held by: {holderOf(handoffSeat)}</p>}
      </Card>

      <Card>
        <CardHeader title="Handoffs" />
        {handoffs.length === 0 ? (
          <EmptyState title="No handoffs yet" description="Confirmed handoffs show here." />
        ) : (
          <ul className="space-y-2">
            {handoffs.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {seatTitle(h.position_id)}: {nameOf(h.from_user_id)} to {nameOf(h.to_user_id)} on {h.effective_on}
                  {h.status === "failed" && h.result?.reason ? <span className="block text-xs text-red-600">{h.result.reason}</span> : null}
                </span>
                <span className="flex items-center gap-2">
                  <Badge
                    label={h.status === "scheduled" ? "Waiting for the date" : h.status === "done" ? `Done · ${h.result?.tasks_moved ?? 0} tasks moved` : h.status === "failed" ? "Did not happen" : "Cancelled"}
                    color={h.status === "done" ? "green" : h.status === "scheduled" ? "yellow" : h.status === "failed" ? "red" : "gray"}
                  />
                  {h.status === "scheduled" && <Button size="sm" variant="ghost" onClick={() => cancelHandoff(h.id)}>Cancel</Button>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
