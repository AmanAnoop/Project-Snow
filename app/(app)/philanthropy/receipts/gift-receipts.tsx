"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Button, Card, CardHeader, Modal } from "@/components/ui";
import { formatCurrency } from "@/lib/utils";

interface Gift {
  id: string;
  donorName: string;
  donorEmail: string | null;
  amount: number;
  receipt: { subject: string; text: string };
}

/** Gifts with their receipt drafts. Shows nothing unless switched on and there are gifts. */
export function GiftReceipts({ orgId }: { orgId: string }) {
  const [gifts, setGifts] = useState<Gift[]>([]);
  const [open, setOpen] = useState<Gift | null>(null);

  /** The gift whose text couldn't be copied for them. */
  const [byHand, setByHand] = useState<string | null>(null);
  const asText = (g: Gift) => `${g.receipt.subject}\n\n${g.receipt.text}`;

  async function copy(g: Gift) {
    try {
      await navigator.clipboard.writeText(asText(g));
      toast.success("Receipt copied");
      setByHand(null);
    } catch {
      setByHand(g.id);
    }
  }

  useEffect(() => {
    let live = true;
    void (async () => {
      const res = await fetch(`/philanthropy/receipts?org_id=${encodeURIComponent(orgId)}`);
      const body = res.ok ? await res.json().catch(() => null) : null;
      if (live) setGifts(body?.on && Array.isArray(body.gifts) ? body.gifts : []);
    })();
    return () => { live = false; };
  }, [orgId]);

  if (!gifts.length) return null;

  return (
    <Card>
      <CardHeader title="Gifts and receipts" description="Receipts are drafts. Nothing is emailed yet." />
      <ul className="divide-y divide-border">
        {gifts.map((g) => (
          <li key={g.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="min-w-0 truncate">{g.donorName} · {formatCurrency(g.amount)}</span>
            <Button size="sm" variant="secondary" onClick={() => setOpen(g)}>Receipt</Button>
          </li>
        ))}
      </ul>
      <Modal
        open={!!open}
        onClose={() => setOpen(null)}
        title="Receipt"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(null)}>Close</Button>
            <Button onClick={() => void copy(open!)}>Copy</Button>
          </>
        }
      >
        {open && (
          <div className="space-y-3 text-sm">
            {open.donorEmail && <p className="text-muted-foreground break-all">To: {open.donorEmail}</p>}
            <p className="font-semibold">{open.receipt.subject}</p>
            <p className="whitespace-pre-wrap">{open.receipt.text}</p>
            {byHand === open.id && (
              <label className="block space-y-1">
                <span role="alert">Couldn&apos;t copy. Select the text below and copy it by hand.</span>
                <textarea readOnly rows={6} value={asText(open)} onFocus={(e) => e.currentTarget.select()} className="w-full rounded-lg border border-border bg-background p-2 text-sm" />
              </label>
            )}
          </div>
        )}
      </Modal>
    </Card>
  );
}
