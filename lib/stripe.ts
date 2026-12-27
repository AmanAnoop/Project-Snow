import "server-only";

import Stripe from "stripe";
import { randomUUID } from "node:crypto";
import { logError } from "@/lib/api/errors";
import { loadPaymentProvider } from "@/lib/payments/provider";
import { loadCardPaymentStatus } from "@/lib/payments/switch";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { getPlatformSecretSync } from "@/lib/platform-secrets";
import { campaignStatus } from "@/lib/status";
import { createServiceClient } from "@/lib/supabase/server";

let stripeClient: { key: string; client: Stripe } | null = null;

/** True when the saved Stripe key can only make test charges. */
export function hasTestKey(): boolean {
  return /^(sk|rk)_test_\w+$/.test(getPlatformSecretSync("STRIPE_SECRET_KEY") ?? "");
}

/**
 * Every call to Stripe goes through here. A key that could charge a real card
 * is refused, whatever else is switched on.
 */
export function getStripeServer(): Stripe {
  const key = getPlatformSecretSync("STRIPE_SECRET_KEY");
  if (!key) {
    throw new Error("STRIPE_SECRET_KEY is not configured");
  }
  if (!hasTestKey()) {
    throw new Error("Only Stripe test keys are accepted. Real payments are locked.");
  }
  if (stripeClient?.key !== key) {
    stripeClient = { key, client: new Stripe(key, { apiVersion: "2024-06-20", typescript: true }) };
  }
  return stripeClient.client;
}

/** @deprecated Use getStripeServer() */
export const stripe = new Proxy({} as Stripe, {
  get(_target, prop) {
    return Reflect.get(getStripeServer(), prop);
  },
});

/** Throws with a sentence the donor can read when the gift can't be taken. */
/** The donation page can't open. `reason` says why, in words for the donor. */
export class DonationRefusedError extends Error {
  constructor(readonly reason: string) { super(reason); }
}

export async function createPhilanthropyCheckout(opts: {
  campaignId: string;
  orgId: string;
  campaignTitle: string;
  amount: number;
  slug: string;
  donorName?: string;
  donorEmail?: string;
  message?: string;
  isAnonymous?: boolean;
  connectedAccountId: string;
}) {
  const amountCents = Math.round(opts.amount * 100);
  if (!Number.isFinite(amountCents) || amountCents <= 0) throw new DonationRefusedError("Enter an amount to give.");

  // Asked here as well as in the route, so no caller can skip the off switch.
  const provider = await loadPaymentProvider();
  const ready = await loadCardPaymentStatus(opts.orgId, { provider, verify: true });
  if (!provider || !ready.canPay || !ready.accountId) throw new DonationRefusedError(ready.reason ?? "Card payments are off.");
  if (opts.connectedAccountId !== ready.accountId) throw new DonationRefusedError("Donations must go to this chapter's own account.");

  const service = await createServiceClient();
  const { data: campaign, error } = await service.from("philanthropy_campaigns").select("id, start_date, end_date, is_active")
    .eq("id", opts.campaignId).eq("org_id", opts.orgId).eq("is_active", true).maybeSingle();
  if (error) {
    logError("payments.donation", error);
    throw new DonationRefusedError("We couldn't check this campaign. Try again in a minute.");
  }
  if (!campaign || campaignStatus(campaign, await loadOrgTimeZone(service, opts.orgId)) !== "active") {
    throw new DonationRefusedError("This campaign is not open for donations.");
  }

  return provider.createCheckout({
    ref: randomUUID(),
    orgId: opts.orgId,
    accountId: ready.accountId,
    amountCents,
    title: `Donation – ${opts.campaignTitle}`,
    purpose: "donation",
    email: opts.donorEmail || undefined,
    returnPath: `/donate/${encodeURIComponent(opts.slug)}`,
    // recordDonation (lib/payments/settle.ts) reads these back.
    details: {
      type: "philanthropy",
      campaignId: opts.campaignId,
      donorName: opts.isAnonymous ? "Anonymous" : (opts.donorName ?? "Guest"),
      donorEmail: opts.donorEmail ?? "",
      message: opts.message ?? "",
      isAnonymous: opts.isAnonymous ? "true" : "false",
      stripeDestination: ready.accountId,
    },
  });
}

export function formatCurrency(amount: number, currency = "USD") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
  }).format(amount);
}
