"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { Button, Input, Modal, Select } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";

export interface PartySettings { guests_per_member: number; who_may_bring: string; closes_at: string | null; capacity: number | null; host_inside_first: boolean }

/** For whoever keeps the guest list: who may bring guests, how many, until when, and how many fit inside. */
export function GuestSettings({ eventId, settings, onSaved, label = "Guest rules" }: { eventId: string; settings: PartySettings; onSaved: () => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ each: "", who: "members", closes: "", capacity: "", host: false });
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function start() {
    const at = settings.closes_at ? new Date(settings.closes_at) : null;
    // A datetime box shows this phone's own time.
    const local = at ? new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "";
    setForm({ each: String(settings.guests_per_member), who: settings.who_may_bring, closes: local, capacity: settings.capacity === null ? "" : String(settings.capacity), host: settings.host_inside_first });
    setProblem(null);
    setOpen(true);
  }
  async function save() {
    const each = Number(form.each), capacity = form.capacity.trim() === "" ? null : Number(form.capacity);
    if (!Number.isInteger(each) || form.each.trim() === "" || each < 0 || each > 20) { setProblem("Guests for each member is a number from 0 to 20."); return; }
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1)) { setProblem("How many fit is a whole number, or leave it empty."); return; }
    setProblem(null);
    setSaving(true);
    const r = await mutate(`/api/party/events/${eventId}/settings`, { method: "PUT", body: { guestsPerMember: each, whoMayBring: form.who, closesAt: form.closes ? new Date(form.closes).toISOString() : null, capacity, hostInsideFirst: form.host } }, { silent: true, failure: "The rules weren't saved. Try again." });
    setSaving(false);
    if (!r.ok) { setProblem(r.error); return; }
    toast.success("Guest rules saved");
    setOpen(false);
    onSaved();
  }
  return (
    <>
      <Button size="sm" variant="secondary" onClick={start}>{label}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Guest rules" description="They count for everyone from now on. Guests already on the list stay."
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={saving} onClick={() => void save()}>Save</Button></>}>
        <div className="space-y-4">
          <Select label="Who may bring guests" value={form.who} onChange={(e) => setForm({ ...form, who: e.target.value })} options={[{ value: "members", label: "Every member" }, { value: "officers", label: "Officers only" }, { value: "nobody", label: "Nobody" }]} />
          <Input label="Guests for each member" inputMode="numeric" value={form.each} onChange={(e) => setForm({ ...form, each: e.target.value })} />
          <Input label="The list closes (optional)" type="datetime-local" value={form.closes} onChange={(e) => setForm({ ...form, closes: e.target.value })} />
          <Input label="How many people fit inside (optional)" hint="Members, guests and recruits together. The door holds when it is full." inputMode="numeric" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" className="size-5 rounded" checked={form.host} onChange={(e) => setForm({ ...form, host: e.target.checked })} />A guest waits until their host is inside</label>
          {problem && <p role="alert" className="m-0 text-sm text-error">{problem}</p>}
        </div>
      </Modal>
    </>
  );
}
