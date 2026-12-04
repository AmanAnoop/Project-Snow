"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Alert } from "@/components/ui";

export function StripeDestinationBanner({
  orgId,
  canManage = false,
}: {
  orgId: string;
  canManage?: boolean;
}) {
  const [status, setStatus] = useState<"loading" | "connected" | "none" | "incomplete">("loading");

  useEffect(() => {
    fetch(`/api/stripe/connect?org_id=${orgId}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.chargesEnabled) setStatus("connected");
        else if (d.connected) setStatus("incomplete");
        else setStatus("none");
      })
      .catch(() => setStatus("none"));
  }, [orgId]);

  // Nothing to say while checking or once payments work.
  if (status === "loading" || status === "connected") return null;

  return (
    <Alert
      type="warning"
      title="Members cannot pay by card yet"
      description={
        canManage
          ? "Connect the chapter's Stripe account to take card payments. Until then, log cash and checks by hand."
          : "Your treasurer has not turned on card payments yet. Pay them directly and they will log it."
      }
      action={
        canManage ? (
          <Link href="/settings?tab=integrations" className="text-[13px] font-medium text-foreground underline underline-offset-4">
            Connect Stripe
          </Link>
        ) : undefined
      }
    />
  );
}
