import "server-only";

import { ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import { getStripeServer, hasTestKey } from "@/lib/stripe";
import { StripeTestProvider } from "@/lib/payments/stripe-test";
import type { PaymentProvider } from "@/lib/payments/types";

/**
 * The payment company in use, or null when none can be. There is only a test
 * version: a live key counts as no key, so no real charge can be made.
 *
 * This says nothing about whether payments are switched on (see switch.ts).
 * Notices and refunds for payments already under way need it either way.
 */
export function getPaymentProvider(): PaymentProvider | null {
  return hasTestKey() ? new StripeTestProvider(getStripeServer()) : null;
}

/** The same, after loading keys that are saved in the database. */
export async function loadPaymentProvider(): Promise<PaymentProvider | null> {
  await ensurePlatformSecretsLoaded();
  return getPaymentProvider();
}
