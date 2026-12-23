"use client";

import Link from "next/link";
import { Alert } from "@/components/ui";
import type { CardPayments } from "@/components/payments/use-card-payments";

/** Says why there is no card button, or that card payments are only a test. */
export function CardPaymentsNotice({ cards, canManage = false }: { cards: CardPayments | null; canManage?: boolean }) {
  if (!cards) return null;
  if (cards.canPay) {
    return cards.mode === "test"
      ? <Alert type="info" title="Card payments are in test mode" description="Only test cards work, and no real money moves." />
      : null;
  }
  const canFix = canManage && ["chapter", "account", "onboarding", "rehearsal"].includes(cards.step ?? "");
  return (
    <Alert
      type="info"
      title="Card payments are off"
      description={`${cards.reason ?? ""} ${canManage
        ? "Charges, payment plans, reminders and logging cash or checks all work."
        : "Pay your treasurer by cash or check and they will log it."}`.trim()}
      action={canFix ? (
        <Link href="/settings?tab=integrations" className="text-[13px] font-medium text-foreground underline underline-offset-4">
          Set up card payments
        </Link>
      ) : undefined}
    />
  );
}
