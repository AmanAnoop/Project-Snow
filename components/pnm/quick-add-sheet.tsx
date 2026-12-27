"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button, Input, Modal } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";

interface Props {
  orgId: string;
  open: boolean;
  onClose: () => void;
  onAdded: () => void;
  /** Opens the full form with what is typed here; `clientKey` names a recruit already saved. */
  onMore: (draft: { fullName: string; phone: string; clientKey?: string }) => void;
}

/** Name and phone, for adding someone while they are standing there. */
export function QuickAddSheet({ orgId, open, onClose, onAdded, onMore }: Props) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  /** One key for this person, kept until they are known to be saved or refused, so a retry can't add them twice. */
  const key = useRef<string | null>(null);
  /** No reply came: they may or may not be saved. Nothing changes until that is settled. */
  const [unsure, setUnsure] = useState(false);

  async function save(success: string): Promise<string | null> {
    if (!name.trim() || saving.current) return null;
    saving.current = true;
    setBusy(true);
    const clientKey = (key.current ??= crypto.randomUUID());
    const r = await mutate("/api/pnm", {
      method: "POST",
      body: { orgId, fullName: name.trim(), phone: phone.trim(), communicationConsent: false, clientKey },
    }, { success, failure: "Couldn't add them" });
    saving.current = false;
    setBusy(false);
    if (!r.ok) {
      const lost = r.status === 0 || r.status >= 500;
      if (!lost) key.current = null;
      setUnsure(lost);
      return null;
    }
    return clientKey;
  }

  function clear() {
    key.current = null;
    setUnsure(false);
    setName("");
    setPhone("");
    onAdded();
  }

  async function add(andNext: boolean) {
    if (!(await save(`Added ${name.trim()}`))) return;
    clear();
    if (!andNext) onClose();
  }

  async function more() {
    const draft = { fullName: name.trim(), phone: phone.trim() };
    if (!unsure) return onMore(draft);
    // Settle it first, then the full form adds to that same recruit.
    const clientKey = await save(`Saved ${draft.fullName}`);
    if (!clientKey) return;
    clear();
    onMore({ ...draft, clientKey });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void add(false);
  }

  return (
    <Modal open={open} onClose={() => { if (!saving.current) onClose(); }} title="Add recruit" size="sm">
      <form onSubmit={submit} className="space-y-3">
        <Input label="Full name" required autoFocus autoComplete="off" value={name} disabled={busy || unsure} onChange={(e) => setName(e.target.value)} />
        <Input label="Phone (optional)" type="tel" autoComplete="off" value={phone} disabled={busy || unsure} onChange={(e) => setPhone(e.target.value)} />
        {unsure && <p role="status" className="text-sm text-muted-foreground">No reply, so it may not have saved. Add again to check; it won&apos;t be added twice.</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void more()}>More details</Button>
          <Button type="button" variant="secondary" loading={busy} onClick={() => add(true)}>Add and next</Button>
          <Button type="submit" loading={busy}>Add</Button>
        </div>
      </form>
    </Modal>
  );
}
