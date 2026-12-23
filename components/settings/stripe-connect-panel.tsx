"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { CreditCard, ExternalLink } from "lucide-react";
import { Alert, Badge, Button, Card } from "@/components/ui";
import { useCardPayments } from "@/components/payments/use-card-payments";
import { mutate } from "@/lib/client/mutate";
import { PLATFORM_FEE_PERCENT } from "@/lib/payments/fee";

interface Account {
  connected: boolean;
  chargesEnabled?: boolean;
  requirementsDue?: string[];
}

/** A chapter's card payments: the switch, its own Stripe account, then the $1 test. */
export function StripeConnectPanel({ orgId, initialAccountId }: { orgId: string; initialAccountId: string | null }) {
  const { cards, reload } = useCardPayments(orgId);
  const [account, setAccount] = useState<Account>({ connected: Boolean(initialAccountId) });
  const [accountError, setAccountError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const confirmed = useRef(false);

  const loadAccount = useCallback(async () => {
    try {
      const res = await fetch(`/api/stripe/connect?org_id=${encodeURIComponent(orgId)}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) setAccount(data as Account);
      setAccountError(res.ok ? null : (data as { error?: string }).error ?? "We couldn't check your Stripe account.");
    } catch {
      setAccountError("We couldn't check your Stripe account. Check your connection.");
    }
  }, [orgId]);
  useEffect(() => { void loadAccount(); }, [loadAccount]);

  // Back from the $1 payment page: ask what happened instead of trusting the address.
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get("checkout");
    if (!ref || confirmed.current) return;
    confirmed.current = true;
    void mutate("/api/payments/confirm", { body: { checkoutRef: ref } }, { failure: "We couldn't check the $1 payment yet. Refresh in a minute." }).then(() => reload());
  }, [reload]);

  async function run(name: string, url: string, body: object, success?: string) {
    setBusy(name);
    const r = await mutate<{ url?: string; pending?: boolean; message?: string }>(url, { body: { orgId, ...body } });
    setBusy(null);
    if (!r.ok) return;
    if (r.data.pending) toast(r.data.message ?? "Not confirmed yet. Check again later.", { duration: 8000 });
    else if (success) toast.success(success);
    if (r.data.url) window.location.href = r.data.url;
    else await reload();
  }

  if (!cards) return <Card className="h-24 animate-pulse">&nbsp;</Card>;

  const officer = cards.chapterMode !== undefined;
  const on = cards.chapterMode === "test";
  const refundPending = Boolean(cards.rehearsal?.refundPending);
  const paid = cards.rehearsal?.status === "paid" && !cards.rehearsal.refunded;

  return (
    <Card padding="sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="m-0 flex items-center gap-2 text-sm font-semibold"><CreditCard size={16} />Card payments</p>
          <p className="m-0 mt-1 text-[13px] text-muted">
            {on ? "In test mode. Only test cards work, and no real money moves." : "Off. Dues, plans, reminders and logging cash or checks all work without them."}
          </p>
        </div>
        {officer && (
          <Button size="sm" variant="secondary" loading={busy === "switch"} onClick={() => run("switch", "/api/payments/switch", { mode: on ? "off" : "test" }, on ? "Card payments are off" : "Test mode is on")}>
            {on ? "Turn off" : "Turn on test mode"}
          </Button>
        )}
      </div>

      {cards.platformMode === "off" && (
        <Alert className="mt-3" type="info" title="Card payments are turned off on TouseOS for now" description="You can get ready below, but nobody can pay by card yet." />
      )}

      <ol className="m-0 mt-4 list-none p-0">
        <li className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-3">
          <div className="min-w-0 flex-1">
            <p className="m-0 flex items-center gap-2 text-sm font-medium">
              1. Your chapter&apos;s own Stripe account
              {account.chargesEnabled ? <Badge label="Ready" color="green" /> : account.connected ? <Badge label="Not finished" color="yellow" /> : <Badge label="Not connected" color="gray" />}
            </p>
            <p className="m-0 mt-1 text-[13px] text-muted">
              {accountError ?? `Payments go straight to this account. TouseOS keeps ${PLATFORM_FEE_PERCENT}% of each card payment.`}
            </p>
            {!accountError && (account.requirementsDue?.length ?? 0) > 0 && (
              <p className="m-0 mt-1 text-[13px] text-muted">Stripe still needs {account.requirementsDue!.length} more {account.requirementsDue!.length === 1 ? "thing" : "things"} from you.</p>
            )}
          </div>
          {!accountError && !account.chargesEnabled && (
            <Button size="sm" icon={<ExternalLink size={14} />} loading={busy === "connect"} onClick={() => run("connect", "/api/stripe/connect", {})}>
              {account.connected ? "Finish in Stripe" : "Connect Stripe"}
            </Button>
          )}
        </li>
        {officer && (
          <li className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-3">
            <div className="min-w-0 flex-1">
              <p className="m-0 flex items-center gap-2 text-sm font-medium">
                2. The $1 test
                {cards.rehearsalPassed ? <Badge label="Passed" color="green" /> : refundPending ? <Badge label="Refund on its way" color="yellow" /> : paid ? <Badge label="Paid, now refund it" color="yellow" /> : <Badge label="Not done" color="gray" />}
              </p>
              <p className="m-0 mt-1 text-[13px] text-muted">
                {cards.rehearsalPassed
                  ? "The $1 payment and its refund both worked."
                  : cards.canRehearse
                    ? "Pay $1 with the test card 4242 4242 4242 4242, any future date and any code. Then refund it. Both must work before members can pay by card."
                    : cards.reason ?? "Finish the step above first."}
              </p>
            </div>
            {cards.canRehearse && !cards.rehearsalPassed && (
              paid
                ? <Button size="sm" loading={busy === "refund"} onClick={() => run("refund", "/api/payments/rehearsal", { action: "refund" }, "The $1 test passed")}>{refundPending ? "Check the refund" : "Refund the $1"}</Button>
                : <Button size="sm" loading={busy === "pay"} onClick={() => run("pay", "/api/payments/rehearsal", { action: "pay" })}>Pay $1</Button>
            )}
          </li>
        )}
      </ol>
    </Card>
  );
}
