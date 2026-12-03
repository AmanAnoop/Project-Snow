"use client";

import { Avatar, Badge, Button, Card } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { Payment, MemberProfile } from "@/types";

export type PaymentWithMember = Payment & {
  member_profiles: MemberProfile | null;
  payment_items?: { title?: string; category?: string; event_id?: string | null } | { title?: string; category?: string; event_id?: string | null }[] | null;
};

interface PaymentListProps {
  payments: PaymentWithMember[];
  loading?: boolean;
  stripeCheckoutEnabled?: boolean;
  onCopyParentLink?: (payment: PaymentWithMember) => void;
  onPayStripe?: (payment: PaymentWithMember) => void;
  onSelect?: (payment: PaymentWithMember) => void;
  /** A member looking at their own charges: lead with the charge, not their name. */
  ownView?: boolean;
}

export function PaymentList({ payments, loading, stripeCheckoutEnabled = false, onCopyParentLink, onPayStripe, onSelect, ownView = false }: PaymentListProps) {
  if (loading) {
    return <Card className="h-48 animate-pulse bg-surface-2 border-0">&nbsp;</Card>;
  }

  if (payments.length === 0) {
    return null;
  }

  return (
    <ul className="m-0 list-none divide-y divide-border overflow-hidden rounded-[10px] border border-border bg-card p-0">
      {payments.map((p) => {
        const item = Array.isArray(p.payment_items) ? p.payment_items[0] : p.payment_items;
        const chargeTitle = item?.title ?? (item?.category ? item.category.replace(/_/g, " ") : "Dues");
        const memberName = p.member_profiles?.full_name ?? "Member";
        const balance = Math.max(0, Number(p.amount) - Number(p.paid_amount));
        const unpaid = p.status === "pending" || p.status === "overdue" || p.status === "partial";
        const canPayNow = unpaid && Boolean(onPayStripe) && stripeCheckoutEnabled;
        return (
          <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-3">
            <button
              type="button"
              onClick={() => onSelect?.(p)}
              className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 border-0 bg-transparent p-0 text-left text-inherit"
            >
              {!ownView && <Avatar name={memberName} src={p.member_profiles?.profile_photo_url} size="sm" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium leading-[22px] text-foreground">
                  {ownView ? chargeTitle : `${chargeTitle} · ${memberName}`}
                </span>
                <span className="block truncate text-[13px] leading-[18px] text-muted">
                  {p.due_date ? `Due ${formatDate(p.due_date)}` : "No due date"}
                  {p.paid_amount > 0 && p.paid_amount < p.amount && ` · ${formatCurrency(p.paid_amount)} paid`}
                </span>
              </span>
              <span className="flex-shrink-0 text-right">
                <span className={`block text-[15px] font-semibold ${p.status === "overdue" ? "text-error" : "text-foreground"}`}>
                  {formatCurrency(unpaid ? balance : Number(p.amount))}
                </span>
                <Badge
                  label={p.status}
                  color={p.status === "paid" ? "green" : p.status === "overdue" ? "red" : p.status === "pending" ? "yellow" : "gray"}
                />
              </span>
            </button>
            {(canPayNow || (unpaid && onCopyParentLink)) && (
              <span className="flex w-full gap-2 sm:w-auto">
                {canPayNow && (
                  <Button size="sm" className="flex-1 sm:flex-none" onClick={() => onPayStripe?.(p)}>
                    Pay {formatCurrency(balance)}
                  </Button>
                )}
                {unpaid && onCopyParentLink && (
                  <Button variant="secondary" size="sm" className="flex-1 sm:flex-none" onClick={() => onCopyParentLink(p)}>
                    Copy link for a parent
                  </Button>
                )}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
