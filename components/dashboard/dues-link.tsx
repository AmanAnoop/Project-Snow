"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui";

/** Home's way into dues. It offers to pay only where a member can pay by card. */
export function DuesLink({ orgId, payLabel, size }: { orgId?: string | null; payLabel: string; size?: "sm" | "lg" }) {
  // Kept with the chapter it was read for, so another chapter never borrows it.
  const [found, setFound] = useState<{ orgId: string; canPay: boolean } | null>(null);
  const canPay = Boolean(orgId) && found?.orgId === orgId && found?.canPay === true;

  useEffect(() => {
    if (!orgId) return;
    let current = true;
    setFound(null);
    fetch(`/api/payments/status?org_id=${encodeURIComponent(orgId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((status) => { if (current) setFound({ orgId, canPay: status?.canPay === true }); })
      .catch(() => {});
    return () => { current = false; };
  }, [orgId]);

  return (
    <Button asChild variant="accent" size={size}>
      <Link href="/payments">{canPay ? payLabel : "See dues"}</Link>
    </Button>
  );
}
