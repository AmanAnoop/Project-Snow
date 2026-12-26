"use client";

import { useEffect, useState } from "react";
import { CreditCard } from "lucide-react";
import toast from "react-hot-toast";
import { Button, Card, Input } from "@/components/ui";
import { PrintButton } from "@/components/payments/print-button";
import { mutate } from "@/lib/client/mutate";
import { methodName } from "@/lib/payments/receipt-words";
import { formatCurrency, formatDate } from "@/lib/utils";
import { parentAskLine, parentChapterName, parentChargeTitle, parentContactParts, parentLinkLine, parentPaidLine, type ParentPayWho } from "@/components/payments/parent-pay-words";

/** Who to ask about the charge; the chapter email is a link when there is one. */
function ContactLine({ who }: { who: ParentPayWho }) {
  const p = parentContactParts(who);
  return (
    <p className="m-0 border-t border-border pt-3 text-sm text-muted-foreground">
      {p.before}
      {p.email && (
        <a href={`mailto:${p.email}`} className="inline-flex min-h-11 items-center font-medium text-[var(--color-org-text)] underline underline-offset-2">
          {p.email}
        </a>
      )}
      {p.after}
    </p>
  );
}

interface ParentPayData {
  paid: boolean;
  paymentId?: string;
  orgName?: string;
  title?: string;
  memberName?: string;
  /** The chapter's contact email, when the server sends one. */
  contactEmail?: string | null;
  checkoutAmount?: number;
  amount?: number;
  paidAmount?: number;
  dueDate?: string | null;
  status?: string;
  processing?: boolean;
  canPayByCard?: boolean;
  testMode?: boolean;
  receipt?: { receipt_number: number; amount_cents: number; method: string; mode: string | null; charge_title: string | null; created_at: string } | null;
}

export function ParentPayClient({ token }: { token: string }) {
  const [data, setData] = useState<ParentPayData | null>(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [email, setEmail] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    async function load() {
      // Back from the payment page: ask what happened, then show the charge.
      const params = new URLSearchParams(window.location.search);
      const checkoutRef = params.get("checkout");
      if (checkoutRef) {
        await mutate("/api/payments/parent/confirm", { body: { token, checkoutRef } }, { failure: "We couldn't check your payment yet. Refresh in a minute." });
        window.history.replaceState(null, "", window.location.pathname);
      } else if (params.get("cancelled")) {
        toast("Payment cancelled. Nothing was charged.");
      }
      try {
        const res = await fetch(`/api/payments/parent?token=${encodeURIComponent(token)}`);
        const json = await res.json();
        if (!current) return;
        if (res.ok) setData(json as ParentPayData);
        else setLoadError((json as { error?: string }).error ?? "We couldn't open this payment.");
      } catch {
        if (current) setLoadError("We couldn't reach the server. Check your connection and refresh.");
      }
      if (current) setLoading(false);
    }
    void load();
    return () => { current = false; };
  }, [token]);

  async function pay() {
    setPaying(true);
    const r = await mutate<{ url: string }>("/api/payments/parent", { body: { token, email } }, { failure: "The payment page didn't open. Nothing was charged." });
    setPaying(false);
    if (r.ok) window.location.href = r.data.url;
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-1 p-6">
        <Card className="w-full max-w-md h-48 animate-pulse">&nbsp;</Card>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-1 p-6">
        <Card className="w-full max-w-md p-8 text-center">
          <p className="font-semibold text-foreground">{loadError ?? "We couldn't open this payment."}</p>
          <p className="text-sm text-muted-foreground mt-2">If it keeps happening, ask your student or the chapter treasurer for a new link.</p>
        </Card>
      </div>
    );
  }

  if (data.paid) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-1 p-6">
        <Card className="w-full max-w-md p-8 text-center space-y-3">
          <h1 className="text-xl font-semibold tracking-tight">Already paid</h1>
          <p className="text-sm text-muted-foreground">
            {parentPaidLine(data)}
          </p>
          {data.receipt && (
            <div className="space-y-2 border-t border-border pt-3 text-left text-sm">
              <p className="m-0 font-semibold">Receipt no. {data.receipt.receipt_number}</p>
              <p className="m-0 text-muted-foreground">
                {formatCurrency(data.receipt.amount_cents / 100)} for {data.receipt.charge_title ?? "dues"}, {formatDate(data.receipt.created_at)}, {methodName(data.receipt.method)}
              </p>
              {data.receipt.mode === "test" && <p className="m-0 text-muted-foreground">Made in test mode. No real money moved.</p>}
              <PrintButton />
            </div>
          )}
          <ContactLine who={data} />
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-bg p-4 sm:p-6">
      <div className="max-w-md mx-auto space-y-5">
        <header className="space-y-2">
          <p className="m-0 text-xs text-muted-foreground">Payment request for a parent or guardian</p>
          <h1 className="m-0 text-xl font-semibold tracking-tight text-foreground">{parentAskLine(data)}</h1>
          <p className="m-0 text-sm text-muted-foreground">{parentLinkLine(data)}</p>
        </header>

        <Card className="space-y-4">
          <dl className="m-0 space-y-1 text-sm">
            <div className="flex justify-between gap-3 border-b border-border py-2">
              <dt className="text-muted-foreground">Who is asking</dt>
              <dd className="m-0 text-right font-medium text-foreground">{parentChapterName(data)}</dd>
            </div>
            <div className="flex justify-between gap-3 border-b border-border py-2">
              <dt className="text-muted-foreground">What it&apos;s for</dt>
              <dd className="m-0 text-right font-medium text-foreground">{parentChargeTitle(data)}</dd>
            </div>
            {data.memberName && (
              <div className="flex justify-between gap-3 border-b border-border py-2">
                <dt className="text-muted-foreground">For member</dt>
                <dd className="m-0 text-right font-medium text-foreground">{data.memberName}</dd>
              </div>
            )}
          </dl>

          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-surface-1">
              <p className="text-xs text-muted-foreground">Amount due</p>
              <p className="text-xl font-bold text-foreground">{formatCurrency(data.checkoutAmount ?? 0)}</p>
            </div>
            <div className="p-3 rounded-lg bg-surface-1">
              <p className="text-xs text-muted-foreground">Due date</p>
              <p className="text-sm font-medium">{data.dueDate ? formatDate(data.dueDate) : "—"}</p>
            </div>
          </div>

          {data.status === "overdue" && (
            <p className="text-xs text-red-500 font-medium">This balance is past due. Late fees may apply.</p>
          )}

          {data.processing ? (
            <p className="m-0 rounded-lg bg-surface-1 p-3 text-sm text-foreground">
              A bank payment is processing. It can take a few days to clear, and there is nothing more to do.
            </p>
          ) : !data.canPayByCard ? (
            <p className="m-0 rounded-lg bg-surface-1 p-3 text-sm text-foreground">
              Card payments are off for this chapter right now. Pay the treasurer by cash or check and they will log it.
            </p>
          ) : (
            <>
              {data.testMode && <p className="m-0 text-sm text-muted-foreground">Card payments are in test mode. Only test cards work.</p>}
              <Input
                label="Your email (for receipt)"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="parent@email.com"
              />
              <Button
                className="w-full"
                size="lg"
                icon={<CreditCard size={16} />}
                loading={paying}
                onClick={pay}
                disabled={(data.checkoutAmount ?? 0) <= 0}
              >
                Pay {formatCurrency(data.checkoutAmount ?? 0)}
              </Button>
              <p className="text-[11px] text-center text-muted-foreground">
                Payments are processed by Stripe. TouseOS does not store card numbers.
              </p>
            </>
          )}

          <ContactLine who={data} />
        </Card>
      </div>
    </div>
  );
}
