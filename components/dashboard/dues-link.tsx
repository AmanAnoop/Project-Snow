"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui";

/** Home's way into dues. It offers to pay only where a member can pay by card. */
export function DuesLink({ orgId, payLabel, size }: { orgId?: string | null; payLabel: string; size?: "sm" | "lg" }) {
  const [canPay, setCanPay] = useState(false);

  useEffect(() => {
    if (!orgId) return;
    let current = true;
    fetch(`/api/payments/status?org_id=${encodeURIComponent(orgId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((status) => { if (current) setCanPay(status?.canPay === true); })
      .catch(() => {});
    return () => { current = false; };
  }, [orgId]);

  return (
    <Button asChild variant="accent" size={size}>
      <Link href="/payments">{canPay ? payLabel : "See dues"}</Link>
    </Button>
  );
}
