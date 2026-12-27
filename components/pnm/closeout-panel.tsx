"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Modal } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";

interface Closeout {
  on: boolean;
  removeContacts: boolean;
  active: number;
  archived: Array<{ id: string; full_name: string }>;
}

/** Closing out after rush. Shows nothing unless the chapter has it switched on. */
export function CloseoutPanel({ orgId, onChanged }: { orgId: string; onChanged: () => void }) {
  const [data, setData] = useState<Closeout | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/pnm/closeout?org_id=${encodeURIComponent(orgId)}`);
    const body = res.ok ? await res.json().catch(() => null) : null;
    setData(body?.on && Array.isArray(body.archived) ? (body as Closeout) : null);
  }, [orgId]);

  useEffect(() => { void load(); }, [load]);

  if (!data) return null;

  async function send(body: Record<string, unknown>, success: string) {
    setBusy(true);
    const r = await mutate("/api/pnm/closeout", { method: "POST", body: { orgId, ...body } }, { success });
    setBusy(false);
    setConfirming(false);
    if (r.ok) {
      await load();
      onChanged();
    }
  }

  return (
    <Card padding="sm" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">After rush</p>
        <Button size="sm" variant="secondary" disabled={data.active === 0} onClick={() => setConfirming(true)}>
          Close out rush
        </Button>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={data.removeContacts}
          disabled={busy}
          onChange={(e) => send({ action: "retention", removeContacts: e.target.checked }, "Saved")}
        />
        <span>At closeout, also remove phone, email and Instagram from recruits who didn&apos;t accept. This can&apos;t be undone.</span>
      </label>
      {data.archived.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">Archived recruits ({data.archived.length})</summary>
          <ul className="mt-2 space-y-2">
            {data.archived.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-2 text-sm">
                <span className="min-w-0 truncate">{l.full_name}</span>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => send({ action: "restore", pnmId: l.id }, "Restored")}>
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Close out rush"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button loading={busy} onClick={() => send({ action: "closeout" }, "Rush closed out")}>Archive {data.active}</Button>
          </>
        }
      >
        <p className="text-sm">
          All {data.active} active recruits leave your lists. You can restore them.
          {data.removeContacts
            ? " Phone, email and Instagram are removed for those who didn't accept, and can't be brought back. A number that asked for no texts is kept."
            : " Nothing is deleted."}
        </p>
      </Modal>
    </Card>
  );
}
