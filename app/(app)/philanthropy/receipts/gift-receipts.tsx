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
            <Button onClick={() => { void navigator.clipboard.writeText(`${open!.receipt.subject}\n\n${open!.receipt.text}`); toast.success("Receipt copied"); }}>Copy</Button>
          </>
        }
      >
        {open && (
          <div className="space-y-3 text-sm">
            {open.donorEmail && <p className="text-muted-foreground break-all">To: {open.donorEmail}</p>}
            <p className="font-semibold">{open.receipt.subject}</p>
            <p className="whitespace-pre-wrap">{open.receipt.text}</p>
          </div>
        )}
      </Modal>
    </Card>
  );
}
