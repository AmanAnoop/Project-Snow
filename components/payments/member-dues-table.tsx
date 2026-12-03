"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { formatCurrency } from "@/lib/utils";
import type { MemberProfile } from "@/types";
import type { PaymentWithMember } from "@/components/payments/payment-list";

export interface PaymentPlanSummary {
  installments: number;
  nextDueDate: string | null;
}

export interface MemberDuesRow {
  member: MemberProfile;
  amountDue: number;
  amountPaid: number;
  balance: number;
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
      status: "paid",
      lastActivity: null,
      paymentPlan: planByMemberId.get(m.id) ?? null,
    });
  }

  const statusRank: Record<MemberDuesRow["status"], number> = {
    overdue: 4,
    partial: 3,
    pending: 2,
    paid: 1,
  };

  for (const p of payments) {
    if (!p.member_id) continue;
    const row = rows.get(p.member_id);
    if (!row) continue;

    const amount = Number(p.amount);
    const paid = Number(p.paid_amount);
    row.amountDue += amount;
    row.amountPaid += paid;
    row.balance += Math.max(0, amount - paid);

    const pStatus = p.status as MemberDuesRow["status"];
    if (statusRank[pStatus] > statusRank[row.status]) row.status = pStatus;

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
  if (status === "partial") return "yellow";
  return "gray";
}

export function MemberDuesTable({ rows, onSelectMember }: MemberDuesTableProps) {
  if (rows.length === 0) {
    return (
      <p className="type-small" style={{ color: "var(--color-text-secondary)", padding: "16px 0" }}>
        No member dues on record yet.
      </p>
    );
  }

  const hasPlans = rows.some((row) => row.paymentPlan);
  const money = { fontVariantNumeric: "tabular-nums" as const };

  return (
    <>
      {/* Phones: one row per member, what they owe on the right. */}
      <ul className="ds-table-mobile ds-row-list">
        {rows.map((row) => (
          <li key={row.member.id}>
            <button type="button" className="ds-row-list-item" onClick={() => onSelectMember?.(row.member.id)}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium leading-[22px] text-foreground">{row.member.full_name}</span>
                <span className="block truncate text-[13px] leading-[18px] text-muted">
                  {formatCurrency(row.amountPaid)} of {formatCurrency(row.amountDue)} paid
                </span>
              </span>
              <span className="flex-shrink-0 text-right">
                {row.balance > 0 ? (
                  <>
                    <span className={`block text-[15px] font-medium ${row.status === "overdue" ? "text-error" : "text-foreground"}`} style={money}>
                      {formatCurrency(row.balance)}
                    </span>
                    <span className="block text-[12px] text-muted">{row.status === "overdue" ? "overdue" : "due"}</span>
                  </>
                ) : (
                  <Badge label="paid" color="green" />
                )}
              </span>
              <ChevronRight size={16} aria-hidden className="flex-shrink-0 text-tertiary" />
            </button>
          </li>
        ))}
      </ul>

      <div className="ds-table-desktop ds-table-wrap">
        <table className="ds-table">
          <thead>
            <tr>
              <th>Member</th>
              <th className="ds-td-num">Balance</th>
              <th className="ds-td-num">Paid</th>
              <th>Status</th>
              {hasPlans && <th>Payment plan</th>}
              <th>Last activity</th>
              <th><span className="sr-only">Open</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.member.id}>
                <td>
                  <Link href={`/roster/${row.member.id}`} style={{ fontWeight: 500, color: "inherit", textDecoration: "none" }}>
                    {row.member.full_name}
                  </Link>
                </td>
                <td className="ds-td-num" style={{ ...money, fontWeight: row.balance > 0 ? 600 : 400, color: row.status === "overdue" ? "var(--color-error)" : undefined }}>
                  {formatCurrency(row.balance)}
                </td>
                <td className="ds-td-num" style={{ ...money, color: "var(--color-text-secondary)" }}>
                  {formatCurrency(row.amountPaid)} of {formatCurrency(row.amountDue)}
                </td>
                <td>
                  <Badge label={row.status} color={statusColor(row.status)} />
                </td>
                {hasPlans && (
                  <td className="type-small" style={{ color: "var(--color-text-secondary)" }}>
                    {row.paymentPlan
                      ? `${row.paymentPlan.installments} installments${row.paymentPlan.nextDueDate ? ` · next ${new Date(row.paymentPlan.nextDueDate).toLocaleDateString()}` : ""}`
                      : "—"}
                  </td>
                )}
                <td className="type-small" style={{ color: "var(--color-text-secondary)" }}>
                  {row.lastActivity ? new Date(row.lastActivity).toLocaleDateString() : "—"}
                </td>
                <td style={{ textAlign: "right" }}>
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
