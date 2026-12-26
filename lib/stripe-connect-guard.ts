import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCardPaymentStatus } from "@/lib/payments/switch";

/**
 * May this chapter take a card payment right now, and into which account?
 * Donations use this; dues go through lib/payments/checkout.ts, which asks
 * the same question. The first argument is no longer needed.
 */
export async function requireChapterStripeForCheckout(
  _supabase: SupabaseClient,
  orgId: string,
): Promise<{ ok: true; accountId: string } | { ok: false; error: string }> {
  const status = await loadCardPaymentStatus(orgId, { verify: true });
  if (!status.canPay || !status.accountId) return { ok: false, error: status.reason ?? "Card payments are off." };
  return { ok: true, accountId: status.accountId };
}
