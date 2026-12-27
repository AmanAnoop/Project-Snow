"use client";

import { useRef, useState } from "react";
import { FileText } from "lucide-react";
import toast from "react-hot-toast";
import { Button, Input, Modal, Select } from "@/components/ui";
import { toastResponseError } from "@/lib/client/mutate";
import { SPORTS_WAIVER_TYPES } from "@/lib/sports-waiver-types";

/** Officers: record a paper copy a player signed. It is kept with its file and the officer's name. */
export function RecordPaperWaiver({ orgId, players, onRecorded }: { orgId: string; players: Array<{ id: string; name: string }>; onRecorded: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [player, setPlayer] = useState("");
  const [type, setType] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [expiresOn, setExpiresOn] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!player || !type || !file) return;
    setSaving(true);
    const form = new FormData();
    form.set("org_id", orgId);
    form.set("member_id", player);
    form.set("waiver_type", type);
    form.set("file", file);
    if (expiresOn) form.set("expires_on", expiresOn);
    const res = await fetch("/api/waivers/paper", { method: "POST", body: form }).catch(() => new Response(null, { status: 503 }));
    setSaving(false);
    if (!res.ok) {
      await toastResponseError(res, "The paper copy wasn't recorded. Try again.");
      return;
    }
    toast.success("Paper copy recorded");
    setOpen(false);
    setPlayer("");
    setType("");
    setFile(null);
    setExpiresOn("");
    onRecorded();
  }

  return (
    <div className="mb-3">
      <Button size="sm" variant="secondary" icon={<FileText size={14} />} onClick={() => setOpen(true)}>Record a paper copy</Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Record a paper copy"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => { void save(); }} loading={saving} disabled={!player || !type || !file}>Record</Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Use this when a player signed on paper. It is marked as a paper copy with your name, not as the player&apos;s own signature.</p>
          <Select label="Player" value={player} onChange={(e) => setPlayer(e.target.value)} options={[{ value: "", label: "Choose a player" }, ...players.map((p) => ({ value: p.id, label: p.name }))]} />
          <Select label="Waiver" value={type} onChange={(e) => setType(e.target.value)} options={[{ value: "", label: "Choose a waiver" }, ...SPORTS_WAIVER_TYPES.map((t) => ({ value: t.key, label: t.label }))]} />
          <Input label="Counts through (optional)" type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
          <input ref={fileRef} type="file" aria-label="Photo or scan of the signed copy" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>{file ? file.name : "Add a photo or scan"}</Button>
        </div>
      </Modal>
    </div>
  );
}
