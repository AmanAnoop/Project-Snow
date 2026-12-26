import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { logError } from "@/lib/api/errors";
import { loadPaymentProvider } from "@/lib/payments/provider";
import type { PaymentMode, PaymentProvider } from "@/lib/payments/types";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Whether a chapter can take card payments. Dues, plans, reminders and
 * logging cash or checks never ask this: they work with payments off.
 *
 * There are two switches, one for the platform and one per chapter, each
 * off, test or live. The more careful one wins, and anything missing or
 * unreadable is off.
 */

/**
 * Real money stays locked. The database refuses to save "live" too
 * (migrations 221 and 222), and only test keys are accepted (lib/stripe.ts).
 */
const LIVE_PAYMENTS_UNLOCKED: boolean = false;

const ORDER: PaymentMode[] = ["off", "test", "live"];
export const PLATFORM_MODE_KEY = "payments_mode";

export function asMode(value: unknown): PaymentMode {
  return ORDER.includes(value as PaymentMode) ? (value as PaymentMode) : "off";
}

export function effectiveMode(platform: unknown, chapter: unknown): PaymentMode {
  const mode = ORDER[Math.min(ORDER.indexOf(asMode(platform)), ORDER.indexOf(asMode(chapter)))];
  return mode === "live" && !LIVE_PAYMENTS_UNLOCKED ? "off" : mode;
}

/** The step that is holding card payments back. */
export type PaymentStep = "platform" | "chapter" | "provider" | "account" | "onboarding" | "rehearsal" | "test_site" | "error";

export interface CardPaymentStatus {
  mode: PaymentMode;
  chapterMode: PaymentMode;
  platformMode: PaymentMode;
  /** Members and parents may pay by card. */
  canPay: boolean;
  /** The treasurer may run the $1 test. */
  canRehearse: boolean;
  rehearsalPassed: boolean;
  accountId: string | null;
  step: PaymentStep | null;
  /** Plain words for whoever is looking. Null when card payments work. */
  reason: string | null;
}

const REASONS: Record<PaymentStep, string> = {
  platform: "Card payments are turned off on TouseOS for now.",
  chapter: "Your chapter has not turned on card payments.",
  provider: "Card payments are not set up on TouseOS yet.",
  account: "Your chapter needs its own Stripe account before it can take card payments.",
  onboarding: "Your chapter's Stripe account is not finished. The treasurer can finish it in Settings.",
  rehearsal: "The treasurer still has to run the $1 test before members can pay by card.",
  test_site: "Card payments are in test mode, so members can't pay by card here yet.",
  error: "We couldn't check card payments. Try again in a minute.",
};

export async function loadPlatformMode(service: SupabaseClient): Promise<PaymentMode> {
  const { data, error } = await service.from("platform_settings").select("value").eq("key", PLATFORM_MODE_KEY).maybeSingle();
  if (error) throw error;
  return asMode((data?.value as { mode?: unknown } | null)?.mode);
}

/** `verify` also asks the provider whether the account can still take payments. Use it before taking money. */
export async function loadCardPaymentStatus(
  orgId: string,
  options: { provider?: PaymentProvider | null; verify?: boolean } = {},
): Promise<CardPaymentStatus> {
  const status: CardPaymentStatus = {
    mode: "off", chapterMode: "off", platformMode: "off", canPay: false, canRehearse: false, rehearsalPassed: false, accountId: null, step: null, reason: null,
  };
  const stopAt = (step: PaymentStep): CardPaymentStatus => ({ ...status, step, reason: REASONS[step] });

  try {
    const service = await createServiceClient();
    const [platformMode, chapter, org] = await Promise.all([
      loadPlatformMode(service),
      service.from("org_payment_settings").select("mode, rehearsal_account_id, rehearsal_passed_at").eq("org_id", orgId).maybeSingle(),
      service.from("organizations").select("stripe_account_id, settings").eq("id", orgId).maybeSingle(),
    ]);
    if (chapter.error) throw chapter.error;
    if (org.error) throw org.error;

    status.platformMode = platformMode;
    status.chapterMode = asMode(chapter.data?.mode);
    status.mode = effectiveMode(platformMode, status.chapterMode);
    status.accountId = (org.data?.stripe_account_id as string | null | undefined) ?? null;
    status.rehearsalPassed = Boolean(
      status.accountId && chapter.data?.rehearsal_passed_at && chapter.data.rehearsal_account_id === status.accountId,
    );
    if (status.mode === "off") return stopAt(platformMode === "off" ? "platform" : "chapter");

    const provider = options.provider === undefined ? await loadPaymentProvider() : options.provider;
    if (!provider || provider.mode !== status.mode) return stopAt("provider");
    if (!status.accountId) return stopAt("account");

    const { data: sharing, error: sharingError } = await service.from("organizations").select("id").eq("stripe_account_id", status.accountId).limit(2);
    if (sharingError) throw sharingError;
    if ((sharing ?? []).length !== 1) return stopAt("account");

    const saved = (org.data?.settings as { stripe_connect?: { charges_enabled?: boolean } } | null)?.stripe_connect;
    const ready = options.verify
      ? (await provider.getAccount(status.accountId)).chargesEnabled
      : saved?.charges_enabled === true;
    if (!ready) return stopAt("onboarding");

    status.canRehearse = true;
    if (!status.rehearsalPassed) return stopAt("rehearsal");
    // Anyone can type in a test card. On the real site that would clear real
    // dues for free, so there test mode is only for the $1 test.
    if (status.mode === "test" && process.env.VERCEL_ENV === "production") return stopAt("test_site");
    return { ...status, canPay: true };
  } catch (err) {
    logError("payments.status", err);
    return { ...stopAt("error"), canRehearse: false };
  }
}
