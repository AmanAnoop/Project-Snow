import "server-only";

import Stripe from "stripe";
import { platformFeeCents } from "@/lib/payments/fee";
import {
  ProviderRefusedError,
  type AccountStatus,
  type CheckoutInput,
  type CheckoutState,
  type CheckoutStatus,
  type PaymentProvider,
  type ProviderNotice,
  type RefundResult,
} from "@/lib/payments/types";
import { getPlatformSecretSync } from "@/lib/platform-secrets";
import { publicAppUrl } from "@/lib/supabase/public-config";

const EXPAND = ["payment_intent.latest_charge"];

function statusOf(session: Stripe.Checkout.Session, intent: Stripe.PaymentIntent | null): CheckoutStatus {
  if (session.status === "expired") return "expired";
  if (session.status !== "complete") return "open";
  if (session.payment_status === "paid") return "paid";
  // Bank payments finish the page first and clear days later, or bounce.
  return intent?.status === "requires_payment_method" || intent?.status === "canceled" ? "failed" : "processing";
}

/** Needs the session read with `EXPAND`. */
export function checkoutStateFromSession(session: Stripe.Checkout.Session): CheckoutState {
  const intent = session.payment_intent && typeof session.payment_intent === "object" ? session.payment_intent : null;
  const charge = intent?.latest_charge && typeof intent.latest_charge === "object" ? intent.latest_charge : null;
  const destination = intent?.transfer_data?.destination ?? null;
  return {
    id: session.id,
    ref: session.metadata?.checkoutRef ?? null,
    status: statusOf(session, intent),
    amountCents: session.amount_total ?? 0,
    paymentRef: intent?.id ?? null,
    destination: typeof destination === "string" ? destination : destination?.id ?? null,
    receiptUrl: charge?.receipt_url ?? null,
    refundedCents: charge?.amount_refunded ?? 0,
    disputed: Boolean(charge?.disputed),
    metadata: session.metadata ?? {},
    createdAt: new Date(session.created * 1000).toISOString(),
  };
}

const DISPUTE_STATES: Record<string, "won" | "lost"> = { won: "won", lost: "lost", warning_closed: "won" };

/** Throws when the signature is wrong or no signing secret is set. */
export function readStripeNotice(body: string, signature: string): ProviderNotice {
  const secret = getPlatformSecretSync("STRIPE_WEBHOOK_SECRET");
  if (!secret) throw new Error("STRIPE_WEBHOOK_SECRET is not configured");
  const event = Stripe.webhooks.constructEvent(body, signature, secret);
  const base = { id: event.id, livemode: event.livemode };
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired":
      return { ...base, type: "checkout", checkoutId: event.data.object.id };
    case "charge.dispute.created":
    case "charge.dispute.closed": {
      const dispute = event.data.object;
      const paymentRef = typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id;
      if (!paymentRef) return { ...base, type: "other" };
      const state = event.type === "charge.dispute.created" ? "opened" : DISPUTE_STATES[dispute.status] ?? "lost";
      return { ...base, type: "dispute", state, paymentRef, amountCents: dispute.amount };
    }
    case "account.updated": {
      const account = event.data.object;
      return { ...base, type: "account", accountId: account.id, chargesEnabled: account.charges_enabled, detailsSubmitted: account.details_submitted };
    }
    default:
      return { ...base, type: "other" };
  }
}

/** Anything Stripe has not called succeeded is still pending, whatever it is named. */
function refundResult(refund: { id: string; status: string | null }): RefundResult {
  return { id: refund.id, status: refund.status === "succeeded" ? "succeeded" : "pending" };
}

const didNotGoThrough = (status: string | null) => status === "failed" || status === "canceled";

/** Stripe with a test key. `getStripeServer` refuses any other key. */
export class StripeTestProvider implements PaymentProvider {
  readonly name = "stripe";
  readonly mode = "test" as const;

  constructor(private readonly stripe: Stripe) {}

  async createCheckout(input: CheckoutInput) {
    if (!input.accountId) throw new Error("A checkout needs the chapter's own merchant account");
    const fee = platformFeeCents(input.amountCents);
    const metadata = { checkoutRef: input.ref, orgId: input.orgId, purpose: input.purpose };
    const back = `${input.returnPath}${input.returnPath.includes("?") ? "&" : "?"}`;
    const session = await this.stripe.checkout.sessions.create(
      {
        mode: "payment",
        // Bank payments are for dues. The $1 test must clear on the spot.
        payment_method_types: input.purpose === "dues" ? ["card", "us_bank_account"] : ["card"],
        line_items: [{
          price_data: { currency: "usd", product_data: { name: input.title }, unit_amount: input.amountCents },
          quantity: 1,
        }],
        success_url: publicAppUrl(`${back}success=1&checkout=${input.ref}`, input.origin),
        cancel_url: publicAppUrl(`${back}cancelled=1`, input.origin),
        customer_email: input.email,
        metadata: { ...input.details, ...metadata },
        payment_intent_data: {
          ...(fee > 0 ? { application_fee_amount: fee } : {}),
          transfer_data: { destination: input.accountId },
          metadata,
        },
      },
      { idempotencyKey: `checkout:${input.ref}` },
    );
    if (!session.url) throw new Error("The payment page has no address");
    return { id: session.id, url: session.url };
  }

  async getCheckout(id: string) {
    return checkoutStateFromSession(await this.stripe.checkout.sessions.retrieve(id, { expand: EXPAND }));
  }

  async closeCheckout(id: string) {
    const state = await this.getCheckout(id);
    if (state.status !== "open") return state;
    try {
      await this.stripe.checkout.sessions.expire(id);
    } catch (err) {
      // Someone may have paid between the two calls; the state below says.
      if (!(err instanceof Stripe.errors.StripeInvalidRequestError)) throw err;
    }
    return this.getCheckout(id);
  }

  async refund({ paymentRef, amountCents, key }: { paymentRef: string; amountCents: number; key: string }): Promise<RefundResult> {
    try {
      // Stripe forgets idempotency keys after a day, so ours is also written on
      // the refund itself. One that is already there is never sent again.
      const earlier: RefundResult[] = [];
      let failed = 0;
      for await (const made of this.stripe.refunds.list({ payment_intent: paymentRef, limit: 100 })) {
        if (made.metadata?.refundKey !== key) continue;
        if (didNotGoThrough(made.status)) failed += 1;
        else earlier.push(refundResult(made));
      }
      const existing = earlier.find((r) => r.status === "succeeded") ?? earlier[0];
      if (existing) return existing;
      const intent = await this.stripe.paymentIntents.retrieve(paymentRef);
      // The money is in the chapter's account, so it has to come back from
      // there, and the platform's fee goes back with it.
      const fromChapter = Boolean(intent.transfer_data?.destination);
      const refund = await this.stripe.refunds.create(
        {
          payment_intent: paymentRef,
          amount: amountCents,
          metadata: { refundKey: key },
          ...(fromChapter ? { reverse_transfer: true } : {}),
          ...(fromChapter && Number(intent.application_fee_amount ?? 0) > 0 ? { refund_application_fee: true } : {}),
        },
        // Stripe repeats its first answer for a key it has seen. After a refund
        // failed, that answer is out of date, so the next try gets a new key.
        { idempotencyKey: failed > 0 ? `${key}:${failed + 1}` : key },
      );
      if (didNotGoThrough(refund.status)) throw new ProviderRefusedError("The refund failed");
      return refundResult(refund);
    } catch (err) {
      // 409: the same refund is being made by another request right now.
      const clash = err instanceof Stripe.errors.StripeError && (err.statusCode === 409 || err.code === "idempotency_key_in_use");
      if (clash) throw err;
      if (err instanceof Stripe.errors.StripeInvalidRequestError || err instanceof Stripe.errors.StripeCardError) {
        throw new ProviderRefusedError(err.message);
      }
      throw err;
    }
  }

  async getAccount(accountId: string): Promise<AccountStatus> {
    const account = await this.stripe.accounts.retrieve(accountId);
    return { chargesEnabled: account.charges_enabled, detailsSubmitted: account.details_submitted };
  }

  readNotice(body: string, signature: string) {
    return readStripeNotice(body, signature);
  }

  async listCheckouts(since: Date) {
    const states: CheckoutState[] = [];
    const list = this.stripe.checkout.sessions.list({
      created: { gte: Math.floor(since.getTime() / 1000) },
      limit: 100,
      expand: EXPAND.map((path) => `data.${path}`),
    });
    for await (const session of list) states.push(checkoutStateFromSession(session));
    return states;
  }
}
