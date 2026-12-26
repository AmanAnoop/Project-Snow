"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui";
import { receiptStatus } from "@/lib/payments/receipt-words";
import { formatCurrency, formatDate } from "@/lib/utils";

interface ReceiptRow {
  id: string;
  receipt_number: number;
  kind: "payment" | "refund";
  status: string;
  method: string;
  amount_cents: number;
  created_at: string;
}

export function ReceiptList({ orgId, paymentId }: { orgId: string; paymentId: string }) {
  const [rows, setRows] = useState<ReceiptRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    setRows(null);
    setFailed(false);
    fetch(`/api/payments/receipts?org_id=${encodeURIComponent(orgId)}&payment_id=${encodeURIComponent(paymentId)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data = (await res.json()) as ReceiptRow[];
        if (current) setRows(data);
      })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [orgId, paymentId]);

  if (failed) return <p className="m-0 text-[13px] text-muted">We couldn&apos;t load the receipts. Close this and try again.</p>;
  if (!rows || rows.length === 0) return null;
  return (
    <div>
      <p className="m-0 mb-1 text-sm font-semibold">Receipts</p>
      <ul className="m-0 list-none p-0">
        {rows.map((r) => {
          const status = receiptStatus(r.kind, r.status);
          return (
            <li key={r.id} className="border-b border-border">
              <Link href={`/payments/receipt/${r.id}`} className="flex min-h-[44px] items-center gap-3 text-sm text-foreground no-underline hover:underline">
                <span className="flex-1">No. {r.receipt_number} · {formatDate(r.created_at)}</span>
                <Badge label={status.label} color={status.color} />
                <span className="tabular-nums">{r.kind === "refund" ? "−" : ""}{formatCurrency(r.amount_cents / 100)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
