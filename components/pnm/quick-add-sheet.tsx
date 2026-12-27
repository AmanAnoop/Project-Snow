"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button, Input, Modal } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";

interface Props {
  orgId: string;
  open: boolean;
  onClose: () => void;
  onAdded: () => void;
  /** Opens the full form with what is typed here. */
  onMore: (draft: { fullName: string; phone: string }) => void;
}

/** Name and phone, for adding someone while they are standing there. */
export function QuickAddSheet({ orgId, open, onClose, onAdded, onMore }: Props) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  /** One key for this person, kept until they are saved, so a retry can't add them twice. */
  const key = useRef<string | null>(null);
  const typed = (set: (v: string) => void) => (value: string) => { key.current = null; set(value); };

  async function add(andNext: boolean) {
    if (!name.trim() || saving.current) return;
    saving.current = true;
    setBusy(true);
    const r = await mutate("/api/pnm", {
      method: "POST",
      body: { orgId, fullName: name.trim(), phone: phone.trim(), communicationConsent: false, clientKey: (key.current ??= crypto.randomUUID()) },
    }, { success: `Added ${name.trim()}`, failure: "Couldn't add them" });
    saving.current = false;
    setBusy(false);
    if (!r.ok) return;
    key.current = null;
    setName("");
    setPhone("");
    onAdded();
    if (!andNext) onClose();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void add(false);
  }

  return (
    <Modal open={open} onClose={onClose} title="Add recruit" size="sm">
      <form onSubmit={submit} className="space-y-3">
        <Input label="Full name" required autoFocus autoComplete="off" value={name} onChange={(e) => typed(setName)(e.target.value)} />
        <Input label="Phone (optional)" type="tel" autoComplete="off" value={phone} onChange={(e) => typed(setPhone)(e.target.value)} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onMore({ fullName: name.trim(), phone: phone.trim() })}>More details</Button>
          <Button type="button" variant="secondary" loading={busy} onClick={() => add(true)}>Add and next</Button>
          <Button type="submit" loading={busy}>Add</Button>
        </div>
      </form>
    </Modal>
  );
}
