"use client";

import { useCallback, useEffect, useState } from "react";

export interface CardPayments {
  canPay: boolean;
  mode: "off" | "test" | "live";
  step: string | null;
  reason: string | null;
  /** Officers only. */
  platformMode?: string;
  chapterMode?: string;
  hasAccount?: boolean;
  canRehearse?: boolean;
  rehearsalPassed?: boolean;
  rehearsal?: { status: string; refunded: boolean; refundPending: boolean } | null;
}

const UNKNOWN: CardPayments = { canPay: false, mode: "off", step: "error", reason: "We couldn't check card payments. Try again in a minute." };

/** Whether card payments work in this chapter. Null while checking. Anything unclear means no. */
export function useCardPayments(orgId: string | null) {
  const [cards, setCards] = useState<CardPayments | null>(null);

  const reload = useCallback(async () => {
    if (!orgId) return;
    try {
      const res = await fetch(`/api/payments/status?org_id=${encodeURIComponent(orgId)}`);
      setCards(res.ok ? ((await res.json()) as CardPayments) : UNKNOWN);
    } catch {
      setCards(UNKNOWN);
    }
  }, [orgId]);

  useEffect(() => {
    setCards(null);
    void reload();
  }, [reload]);

  return { cards, reload };
}
