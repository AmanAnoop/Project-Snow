"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Modal } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";

interface Closeout {
  on: boolean;
  removeContacts: boolean;
  activeIds: string[];
  archived: Array<{ id: string; full_name: string }>;
}

/** Closing out after rush. Shows nothing unless the chapter has it switched on. */
export function CloseoutPanel({ orgId, onChanged }: { orgId: string; onChanged: () => void }) {
  const [data, setData] = useState<Closeout | null>(null);
  /** What the officer is being asked to confirm, as it was when shown. */
  const [review, setReview] = useState<{ pnmIds: string[]; removeContacts: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/pnm/closeout?org_id=${encodeURIComponent(orgId)}`);
    const body = res.ok ? await res.json().catch(() => null) : null;
    const next = body?.on && Array.isArray(body.archived) ? (body as Closeout) : null;
    setData(next);
    return next;
  }, [orgId]);

  useEffect(() => { void load(); }, [load]);

  if (!data) return null;

  /** Reads the list again, so what is shown is what gets confirmed. */
  async function openReview() {
    const fresh = await load();
    setReview(fresh?.activeIds.length ? { pnmIds: fresh.activeIds, removeContacts: fresh.removeContacts } : null);
  }

  async function send(body: Record<string, unknown>, success: string) {
    setBusy(true);
    const r = await mutate("/api/pnm/closeout", { method: "POST", body: { orgId, ...body } }, { success });
    setBusy(false);
    if (r.ok) {
      setReview(null);
      await load();
      onChanged();
    } else if (body.action === "closeout") {
      // Something moved: show the new list and choice before asking again.
      await openReview();
    }
  }

  return (
    <Card padding="sm" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">After rush</p>
        <Button size="sm" variant="secondary" disabled={data.activeIds.length === 0} onClick={() => void openReview()}>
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
        open={review !== null}
        onClose={() => setReview(null)}
        title="Close out rush"
        footer={
          review && (
            <>
              <Button variant="secondary" onClick={() => setReview(null)}>Cancel</Button>
              <Button variant={review.removeContacts ? "danger" : "primary"} loading={busy} onClick={() => send({ action: "closeout", ...review }, "Rush closed out")}>
                {review.removeContacts ? `Archive ${review.pnmIds.length} and remove contacts` : `Archive ${review.pnmIds.length}`}
              </Button>
            </>
          )
        }
      >
        {review && (
          <p className="text-sm">
            {review.pnmIds.length} active recruits leave your lists. You can restore them.
            {review.removeContacts
              ? " Phone, email and Instagram are permanently removed for those in this batch who didn't accept. They can't be brought back, even if you restore someone. A number that asked for no texts is kept."
              : " Nothing is deleted."}
          </p>
        )}
      </Modal>
    </Card>
  );
}
