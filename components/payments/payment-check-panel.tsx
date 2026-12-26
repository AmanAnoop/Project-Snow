"use client";

import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Button, Section } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import { formatDate } from "@/lib/utils";

interface Mismatch {
  id: string;
  detail: string;
  lastSeenAt: string;
  checkoutRef: string | null;
}

/** Differences the nightly check found between our records and Stripe. Shown only when there are some. */
export function PaymentCheckPanel({ orgId, onChanged }: { orgId: string; onChanged: () => void }) {
  const [rows, setRows] = useState<Mismatch[]>([]);
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/payments/mismatches?org_id=${encodeURIComponent(orgId)}`);
      setFailed(!res.ok);
      if (res.ok) setRows((await res.json()) as Mismatch[]);
    } catch {
      setFailed(true);
    }
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  async function checkAgain(row: Mismatch) {
    setChecking(row.id);
    const r = await mutate<{ status: string; refundPending: boolean }>("/api/payments/confirm", { body: { checkoutRef: row.checkoutRef } }, { failure: "Couldn't check. Try again." });
    setChecking(null);
    if (!r.ok) return;
    if (r.data.refundPending) {
      toast.error("Stripe hasn't confirmed sending the extra money back. Try again later.");
      return;
    }
    toast.success("Checked with Stripe. The charge is up to date.");
    setRows((all) => all.filter((m) => m.id !== row.id));
    onChanged();
  }

  if (failed) {
    return (
      <Section title="Card payment check">
        <p className="m-0 text-[13px] text-muted">We couldn&apos;t load the card payment check.</p>
        <Button variant="secondary" size="sm" className="mt-2" onClick={load}>Try again</Button>
      </Section>
    );
  }
  if (rows.length === 0) return null;
  return (
    <Section title="Card payment check">
      <p className="m-0 mb-2 text-[13px] text-muted">
        The nightly check found these differences. Nothing was changed. The date shows when each one was last seen.
      </p>
      <ul className="m-0 list-none p-0">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-foreground">{row.detail}</span>
              <span className="block text-xs text-muted">Last seen {formatDate(row.lastSeenAt)}</span>
            </span>
            {row.checkoutRef && (
              <Button variant="secondary" size="sm" loading={checking === row.id} onClick={() => checkAgain(row)}>Check with Stripe</Button>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}
