"use client";

import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Button, ErrorState, Input, Modal, Section, Textarea, useConfirm } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import { formatInZone } from "@/lib/datetime";

interface Entry { id: string; name: string; email: string | null; phone: string | null; reason: string; review_on: string }
const key = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const BLANK = { id: "", name: "", email: "", phone: "", reason: "", reviewOn: "" };

/** The chapter's private list: people the door asks an officer about. It never refuses anyone by itself. */
export function GuestBlocks({ orgId }: { orgId: string }) {
  const confirm = useConfirm();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState<typeof BLANK | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    const res = await fetch(`/api/party/blocks?org_id=${encodeURIComponent(orgId)}`, { cache: "no-store" }).catch(() => null);
    const body = res?.ok ? await res.json().catch(() => null) : null;
    if (Array.isArray(body)) setEntries(body); else setFailed(true);
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    if (!form) return;
    if (!form.name.trim() || !form.reason.trim() || !form.reviewOn) { setProblem("A name, a reason and a review date are needed."); return; }
    setProblem(null);
    setSaving(true);
    const { id, ...rest } = form;
    const r = await mutate("/api/party/blocks", { method: id ? "PATCH" : "POST", body: { orgId, ...(id ? { id } : {}), ...rest } }, { silent: true, failure: "That wasn't saved. Try again." });
    setSaving(false);
    if (!r.ok) { setProblem(r.error); return; }
    toast.success("Saved");
    setForm(null);
    void load();
  }
  async function remove(e: Entry) {
    if (!(await confirm({ title: `Take ${e.name} off this list?`, description: "The door stops asking about them. The note is deleted.", confirmLabel: "Take off", danger: true }))) return;
    const r = await mutate(`/api/party/blocks?org_id=${encodeURIComponent(orgId)}&id=${e.id}`, { method: "DELETE" }, { failure: "They are still on the list. Try again." });
    if (r.ok) void load();
  }
  const today = key(0);
  return (
    <Section title="Ask an officer about" action={<Button size="sm" variant="secondary" onClick={() => { setProblem(null); setForm({ ...BLANK, reviewOn: key(180) }); }}>Add someone</Button>}>
      <p className="m-0 text-sm text-muted">When one of these people comes to the door, it asks you. It never turns anyone away by itself, and they can always get a Safe Ride. Only people who keep the guest list see this, and no other chapter does.</p>
      {failed && <ErrorState title="The list didn't load" description="Check your connection and try again." onRetry={() => void load()} />}
      {entries && (entries.length === 0 ? <p className="m-0 mt-3 text-sm">Nobody is on it.</p> : (
        <ul className="m-0 mt-3 list-none divide-y divide-border border-y border-border p-0">
          {entries.map((e) => (
            <li key={e.id} className="flex items-start gap-2 py-3">
              <div className="min-w-0 flex-1 text-sm">
                <p className="m-0 font-medium">{e.name}</p>
                <p className="m-0 break-words text-muted">{e.reason}</p>
                <p className={`m-0 mt-0.5 text-xs ${e.review_on < today ? "font-medium text-warning" : "text-muted"}`}>{e.review_on < today ? "Look at this again. The door has stopped asking." : `Look again by ${formatInZone(e.review_on, "date")}`}</p>
              </div>
              <Button size="sm" variant="ghost" aria-label={`Change the entry for ${e.name}`} onClick={() => { setProblem(null); setForm({ id: e.id, name: e.name, email: e.email ?? "", phone: e.phone ?? "", reason: e.reason, reviewOn: e.review_on < today ? "" : e.review_on }); }}>Change</Button>
              <Button size="sm" variant="ghost" aria-label={`Take ${e.name} off the list`} onClick={() => void remove(e)}>Remove</Button>
            </li>
          ))}
        </ul>
      ))}
      {form && (
        <Modal open onClose={() => setForm(null)} title={form.id ? "Change this entry" : "Ask an officer about someone"} description="Two people can share a name. An email or phone tells them apart."
          footer={<><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button loading={saving} onClick={() => void save()}>Save</Button></>}>
          <div className="space-y-4">
            <Input label="Name" maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <Input label="Email (optional)" type="email" maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <Input label="Phone (optional)" type="tel" maxLength={40} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <Textarea label="Why, for the officer who is asked" maxLength={500} rows={3} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
            <Input label="Look at this again by" type="date" min={today} max={key(365)} value={form.reviewOn} onChange={(e) => setForm({ ...form, reviewOn: e.target.value })} />
            {problem && <p role="alert" className="m-0 text-sm text-error">{problem}</p>}
          </div>
        </Modal>
      )}
    </Section>
  );
}
