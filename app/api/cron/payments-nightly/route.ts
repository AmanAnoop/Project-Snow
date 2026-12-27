import { cronJob } from "@/lib/cron-auth";
import { comparePayments } from "@/lib/payments/compare";
import { loadPaymentProvider } from "@/lib/payments/provider";

/**
 * Compares card payments with the provider once a night; see
 * lib/payments/compare.ts. Each run is recorded with its counts, each new
 * difference becomes one task for the treasurer, and no money ever changes.
 *
 * It isn't in vercel.json yet, so nothing calls it. When scheduled jobs are
 * allowed, one line there turns it on.
 */
export const GET = cronJob("payments-nightly", async (service) => {
  const provider = await loadPaymentProvider();
  if (!provider) return { skipped: "Card payments are not set up." };
  const result = await comparePayments(service, provider);
  // A difference that couldn't be written down is a failed night, so staff hear about it.
  if (result.failed > 0) throw new Error(`${result.failed} of ${result.found} differences could not be written down`);
  return result;
});
