import "server-only";

import { isStripeConfigured } from "@/lib/integrations";
import { hasTestKey, stripe } from "@/lib/stripe";
import { publicAppUrl } from "@/lib/supabase/public-config";

export function isStripeConnectEnabled(): boolean {
  // A live key is treated as no key: see getStripeServer.
  return isStripeConfigured() && hasTestKey() && process.env.STRIPE_CONNECT_ENABLED !== "false";
}

export async function createConnectOnboardingLink(opts: {
  accountId: string;
  orgId: string;
  /** Where the request came from, when the app's address is not set. */
  origin?: string;
}) {
  const link = await stripe.accountLinks.create({
    account: opts.accountId,
    refresh_url: publicAppUrl(`/settings/stripe-return?org_id=${opts.orgId}&refresh=1`, opts.origin),
    return_url: publicAppUrl(`/settings/stripe-return?org_id=${opts.orgId}`, opts.origin),
    type: "account_onboarding",
  });
  return link.url;
}

export async function createExpressConnectAccount(email: string, orgId: string) {
  return stripe.accounts.create({
    type: "express",
    country: "US",
    email,
    capabilities: {
      card_payments: { requested: true },
      transfers: { requested: true },
    },
    metadata: { source: "touseos", orgId },
    // Two taps on "Connect" make one account.
  }, { idempotencyKey: `connect-account:${orgId}:${email}` });
}

export async function getConnectAccountStatus(accountId: string) {
  const account = await stripe.accounts.retrieve(accountId);
  return {
    id: account.id,
    chargesEnabled: account.charges_enabled,
    payoutsEnabled: account.payouts_enabled,
    detailsSubmitted: account.details_submitted,
    requirements: account.requirements?.currently_due ?? [],
  };
}
