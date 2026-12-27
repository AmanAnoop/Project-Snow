"use client";

import { Avatar, Badge, Button, Skeleton } from "@/components/ui";
import { lateFeeDue } from "@/lib/payment-checkout";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { Payment, MemberProfile } from "@/types";

export type PaymentWithMember = Payment & {
  member_profiles: MemberProfile | null;
  /** A bank payment for this charge has started but not cleared. */
  processing?: boolean;
  parent_pay_token?: string | null;
  payment_items?: { title?: string; category?: string; event_id?: string | null } | { title?: string; category?: string; event_id?: string | null }[] | null;
};

interface PaymentListProps {
  payments: PaymentWithMember[];
  /** The chapter's, which decides when a charge is late. */
  timeZone: string;
  loading?: boolean;
  stripeCheckoutEnabled?: boolean;
  onCopyParentLink?: (payment: PaymentWithMember) => void;
  onPayStripe?: (payment: PaymentWithMember) => void;
  onSelect?: (payment: PaymentWithMember) => void;
  /** A member looking at their own charges: lead with the charge, not their name. */
  ownView?: boolean;
}

export function PaymentList({ payments, timeZone, loading, stripeCheckoutEnabled = false, onCopyParentLink, onPayStripe, onSelect, ownView = false }: PaymentListProps) {
  if (loading) {
    return (
      <div aria-busy="true" className="flex flex-col">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex min-h-12 items-center gap-3 border-b border-border py-2">
            <Skeleton className="h-7 w-7 rounded-full" />
            <Skeleton className="h-3.5 flex-1" style={{ maxWidth: 220 }} />
            <span className="flex-1" />
            <Skeleton className="h-3.5 w-14" />
          </div>
        ))}
      </div>
    );
  }

  if (payments.length === 0) {
    return null;
  }

  return (
    <ul className="m-0 list-none p-0">
      {payments.map((p) => {
        const item = Array.isArray(p.payment_items) ? p.payment_items[0] : p.payment_items;
        const chargeTitle = item?.title ?? (item?.category ? item.category.replace(/_/g, " ") : "Dues");
        const memberName = p.member_profiles?.full_name ?? "Member";
        const balance = Math.max(0, Number(p.amount) - Number(p.paid_amount));
        // What the payment page will ask for, late fee included.
        const toPay = balance + lateFeeDue(p, timeZone);
        const unpaid = ["pending", "overdue", "partial", "failed"].includes(p.status);
        const canPayNow = unpaid && !p.processing && Boolean(onPayStripe) && stripeCheckoutEnabled;
        return (
          <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border py-2">
            <button
              type="button"
              onClick={() => onSelect?.(p)}
              className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 border-0 bg-transparent p-0 text-left text-inherit"
            >
              {!ownView && <Avatar name={memberName} src={p.member_profiles?.profile_photo_url} size="sm" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground">
                  {ownView ? chargeTitle : `${chargeTitle} · ${memberName}`}
                </span>
                <span className="block truncate text-xs text-muted">
                  {p.due_date ? `Due ${formatDate(p.due_date)}` : "No due date"}
                  {p.paid_amount > 0 && p.paid_amount < p.amount && ` · ${formatCurrency(p.paid_amount)} paid`}
                </span>
              </span>
              <Badge
                label={p.processing ? "Processing" : p.status === "pending" || p.status === "failed" ? "Due" : p.status === "partial" ? "Part paid" : p.status.charAt(0).toUpperCase() + p.status.slice(1)}
                color={p.processing ? "yellow" : p.status === "paid" ? "green" : p.status === "overdue" ? "red" : unpaid ? "yellow" : "gray"}
              />
              <span className="w-20 shrink-0 text-right font-mono text-[13px] tabular-nums text-foreground">
                {formatCurrency(unpaid ? balance : Number(p.amount))}
              </span>
            </button>
            {(canPayNow || (unpaid && onCopyParentLink && p.parent_pay_token)) && (
              <span className="flex w-full gap-2 sm:w-auto">
                {canPayNow && (
                  <Button size="sm" variant={ownView ? "secondary" : "accent"} className="flex-1 sm:flex-none" onClick={() => onPayStripe?.(p)}>
                    Pay {formatCurrency(toPay)}
                  </Button>
                )}
                {unpaid && onCopyParentLink && p.parent_pay_token && (
                  <Button variant="ghost" size="sm" className="flex-1 sm:flex-none" onClick={() => onCopyParentLink(p)}>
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
