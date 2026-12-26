"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { EmptyState, ErrorState, PageHeader, PageSkeleton, Section } from "@/components/ui";
import { PrintButton } from "@/components/payments/print-button";
import { usePermissions } from "@/hooks/use-permissions";
import { formatCurrency, formatDate } from "@/lib/utils";

interface Handoff {
  summary: { charged: number; collected: number; outstanding: number; overdueAmount: number };
  balances: Array<{ memberId: string; name: string; outstanding: number; overdue: number; nextDueDate: string | null }>;
  plans: Array<{ id: string; name: string; installments: number; left: number; lastDueDate: string | null }>;
  reimbursements: Array<{ id: string; title: string; name: string; amount: number; status: string }>;
  recurring: Array<{ id: string; title: string; amount: number; interval: string | null }>;
  bankPayments: { count: number; amount: number };
}

const HOW_OFTEN: Record<string, string> = { weekly: "every week", monthly: "every month", semesterly: "every semester", annually: "every year" };

function Rows({ rows, empty }: { rows: Array<{ id: string; name: string; note: string; amount: number }>; empty: string }) {
  if (rows.length === 0) return <p className="m-0 text-[13px] text-muted">{empty}</p>;
  return (
    <ul className="m-0 list-none p-0">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-3 border-b border-border py-2.5 text-sm">
          <span className="min-w-0">
            <span className="block text-foreground">{r.name}</span>
            <span className="block text-xs text-muted">{r.note}</span>
          </span>
          <span className="shrink-0 tabular-nums text-foreground">{formatCurrency(r.amount)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function TreasurerHandoffPage() {
  const { orgId, can, loading: orgLoading } = usePermissions();
  const [data, setData] = useState<Handoff | null>(null);
  const [failed, setFailed] = useState(false);
  const allowed = can("manage_payments");

  const load = useCallback(async () => {
    if (!orgId) return;
    setFailed(false);
    try {
      const res = await fetch(`/api/payments/handoff?org_id=${encodeURIComponent(orgId)}`);
      if (!res.ok) throw new Error();
      setData((await res.json()) as Handoff);
    } catch {
      setFailed(true);
    }
  }, [orgId]);
  useEffect(() => { if (allowed) void load(); }, [allowed, load]);

  if (orgLoading) return <PageSkeleton />;
  if (!allowed) return <EmptyState title="This page is for finance officers" description="Your own charges are on the Dues page." action={<Link href="/payments">Go to Dues</Link>} />;
  if (failed) return <ErrorState title="Could not load the handoff" description="Check your connection and try again." onRetry={load} />;
  if (!data) return <PageSkeleton />;

  const waiting = data.reimbursements.reduce((sum, r) => sum + r.amount, 0);
  return (
    <div className="ds-page-stack">
      <PageHeader title="Treasurer handoff" description="What the next treasurer takes over, as of today." action={<PrintButton />} />
      <dl className="m-0 grid grid-cols-2 gap-y-5 border-b border-border pb-5 sm:grid-cols-4">
        {([["Still owed", data.summary.outstanding], ["Overdue", data.summary.overdueAmount], ["Collected", data.summary.collected], ["Reimbursements waiting", waiting]] as const).map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs font-medium text-muted">{label}</dt>
            <dd className="m-0 mt-1 text-xl font-semibold tabular-nums text-foreground">{formatCurrency(value)}</dd>
          </div>
        ))}
      </dl>
      {data.bankPayments.count > 0 && (
        <p className="m-0 text-[13px] text-muted">
          {data.bankPayments.count} bank {data.bankPayments.count === 1 ? "payment" : "payments"} ({formatCurrency(data.bankPayments.amount)}) still processing. They count once the bank clears them.
        </p>
      )}
      <Section title="Open balances">
        <Rows
          empty="Nobody owes anything."
          rows={data.balances.map((b) => ({
            id: b.memberId, name: b.name, amount: b.outstanding,
            note: b.overdue > 0 ? `${formatCurrency(b.overdue)} overdue` : b.nextDueDate ? `Due ${formatDate(b.nextDueDate)}` : "No due date",
          }))}
        />
      </Section>
      <Section title="Payment plans">
        <Rows
          empty="No open payment plans."
          rows={data.plans.map((p) => ({ id: p.id, name: p.name, amount: p.left, note: `${p.installments} installments${p.lastDueDate ? `, last one ${formatDate(p.lastDueDate)}` : ""}` }))}
        />
      </Section>
      <Section title="Reimbursements waiting">
        <Rows
          empty="No reimbursements are waiting."
          rows={data.reimbursements.map((r) => ({
            id: r.id, name: r.title, amount: r.amount,
            note: `${r.name} · ${r.status === "approved" ? "Approved, not paid yet" : r.status === "needs_info" ? "Waiting for more information" : "Waiting for approval"}`,
          }))}
        />
      </Section>
      <Section title="Charges that repeat">
        <Rows empty="No charges repeat on their own." rows={data.recurring.map((r) => ({ id: r.id, name: r.title, amount: r.amount, note: `Charged ${HOW_OFTEN[r.interval ?? "semesterly"] ?? "again"} to every active member` }))} />
      </Section>
    </div>
  );
}
