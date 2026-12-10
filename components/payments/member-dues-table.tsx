"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Avatar, Badge, Button, EmptyState, MemberIdentity } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { MemberProfile } from "@/types";
import type { PaymentWithMember } from "@/components/payments/payment-list";
import { computeLedger } from "@/lib/finance-ledger";

export interface PaymentPlanSummary {
  installments: number;
  nextDueDate: string | null;
}

export interface MemberDuesRow {
  member: MemberProfile;
  amountDue: number;
  amountPaid: number;
  balance: number;
  /** Overpaid money not yet needed by any open charge. */
  credit: number;
  status: "paid" | "pending" | "overdue" | "partial";
  lastActivity: string | null;
  paymentPlan: PaymentPlanSummary | null;
}

interface PlanInput {
  payment_id: string;
  installments: number;
  schedule: Array<{ due_date?: string; status?: string }>;
  payments?: { member_id?: string | null } | null;
}

export function buildMemberDuesRows(
  members: MemberProfile[],
  payments: PaymentWithMember[],
  plans: PlanInput[] = [],
  timeZone?: string,
): MemberDuesRow[] {
  const planByMemberId = new Map<string, PaymentPlanSummary>();
  for (const plan of plans) {
    const memberId = plan.payments?.member_id;
    if (!memberId) continue;
    const schedule = plan.schedule ?? [];
    const pending = schedule.filter((s) => s.status !== "paid");
    const nextDue = pending[0]?.due_date ?? schedule[0]?.due_date ?? null;
    planByMemberId.set(memberId, {
      installments: plan.installments,
      nextDueDate: nextDue,
    });
  }
  const rows = new Map<string, MemberDuesRow>();

  for (const m of members) {
    if (m.membership_status !== "active" && m.membership_status !== "new_member") continue;
    rows.set(m.id, {
      member: m,
      amountDue: 0,
      amountPaid: 0,
      balance: 0,
      credit: 0,
      status: "paid",
      lastActivity: null,
      paymentPlan: planByMemberId.get(m.id) ?? null,
    });
  }

  // Same rules as the database ledger (lib/finance-ledger.ts): void charges
  // ignored, overpayments credited to the member's oldest open charge, so a
  // member can never show "paid more than owed" and still be overdue.
  const ledger = computeLedger(payments, { timeZone });
  for (const m of ledger.members) {
    const row = rows.get(m.memberId);
    if (!row) continue;
    row.amountDue = m.charged;
    row.amountPaid = Math.round((m.charged - m.outstanding) * 100) / 100;
    row.balance = m.outstanding;
    row.credit = m.creditAvailable;
    row.status = m.overdueAmount > 0 ? "overdue" : m.outstanding <= 0 ? "paid" : m.outstanding < m.charged ? "partial" : "pending";
  }
  for (const p of payments) {
    if (!p.member_id) continue;
    const row = rows.get(p.member_id);
    if (!row) continue;
    const activity = p.paid_at ?? p.updated_at ?? p.created_at ?? null;
    if (activity && (!row.lastActivity || activity > row.lastActivity)) {
      row.lastActivity = activity;
    }
  }

  return Array.from(rows.values())
    .filter((r) => r.amountDue > 0)
    .sort((a, b) => b.balance - a.balance);
}

interface MemberDuesTableProps {
  rows: MemberDuesRow[];
  onSelectMember?: (memberId: string) => void;
}

function statusColor(status: MemberDuesRow["status"]) {
  if (status === "paid") return "green";
  if (status === "overdue") return "red";
  return "yellow";
}

const STATUS_LABEL: Record<MemberDuesRow["status"], string> = {
  paid: "Paid",
  pending: "Due",
  partial: "Part paid",
  overdue: "Overdue",
};

export function MemberDuesTable({ rows, onSelectMember }: MemberDuesTableProps) {
  if (rows.length === 0) {
    return <EmptyState title="No charges yet" description="Create a charge and every active member gets a balance here." />;
  }

  const hasPlans = rows.some((row) => row.paymentPlan);
  const rowButton =
    "flex min-h-12 w-full items-center gap-3 border-0 border-b border-solid border-border bg-transparent px-0 py-2 text-left text-sm transition-colors duration-fast hover:bg-bg-subtle";

  return (
    <>
      {/* Phones: one row per member, what they owe on the right. */}
      <ul className="m-0 list-none p-0 lg:hidden">
        {rows.map((row) => (
          <li key={row.member.id}>
            <button type="button" className={rowButton} onClick={() => onSelectMember?.(row.member.id)}>
              <Avatar name={row.member.full_name} src={row.member.profile_photo_url} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-foreground">{row.member.full_name}</span>
                <span className="block truncate text-xs text-muted">
                  {formatCurrency(row.amountPaid)} of {formatCurrency(row.amountDue)} paid
                  {row.credit > 0 && ` · ${formatCurrency(row.credit)} credit`}
                </span>
              </span>
              {row.balance > 0 ? (
                <span className="shrink-0 text-right">
                  <span className="block font-mono text-[13px] tabular-nums text-foreground">{formatCurrency(row.balance)}</span>
                  <span className={`block text-xs ${row.status === "overdue" ? "text-error" : "text-muted"}`}>{STATUS_LABEL[row.status]}</span>
                </span>
              ) : (
                <Badge label="Paid" color="green" />
              )}
              <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />
            </button>
          </li>
        ))}
      </ul>

      <div className="ds-table-wrap hidden lg:block">
        <table className="ds-table">
          <thead>
            <tr>
              <th>Member</th>
              <th>Status</th>
              <th className="text-right">Balance</th>
              <th className="text-right">Paid</th>
              {hasPlans && <th>Payment plan</th>}
              <th>Last activity</th>
              <th><span className="sr-only">Open</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.member.id}>
                <td>
                  <Link href={`/roster/${row.member.id}`} className="text-inherit no-underline">
                    <MemberIdentity name={row.member.full_name} src={row.member.profile_photo_url} size="sm" />
                  </Link>
                </td>
                <td>
                  <Badge label={STATUS_LABEL[row.status]} color={statusColor(row.status)} />
                </td>
                <td className="text-right font-mono text-[13px] tabular-nums text-foreground">{formatCurrency(row.balance)}</td>
                <td className="text-right font-mono text-[13px] tabular-nums text-muted">
                  {formatCurrency(row.amountPaid)} of {formatCurrency(row.amountDue)}
                  {row.credit > 0 && <span className="block text-success">{formatCurrency(row.credit)} credit</span>}
                </td>
                {hasPlans && (
                  <td className="text-[13px] text-muted">
                    {row.paymentPlan
                      ? `${row.paymentPlan.installments} installments${row.paymentPlan.nextDueDate ? ` · next ${formatDate(row.paymentPlan.nextDueDate)}` : ""}`
                      : "—"}
                  </td>
                )}
                <td className="text-[13px] text-muted">{row.lastActivity ? formatDate(row.lastActivity) : "—"}</td>
                <td className="text-right">
                  <Button size="sm" variant="ghost" onClick={() => onSelectMember?.(row.member.id)} aria-label={`Open ${row.member.full_name}'s payments`}>
                    View
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
