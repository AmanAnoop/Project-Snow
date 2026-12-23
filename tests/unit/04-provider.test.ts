import { afterEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";
import { getStripeServer } from "@/lib/stripe";
import { getPaymentProvider } from "@/lib/payments/provider";
import { checkoutStateFromSession, readStripeNotice, StripeTestProvider } from "@/lib/payments/stripe-test";

afterEach(() => vi.unstubAllEnvs());

describe("no real charge is possible", () => {
  it.each(["sk_live_abc", "rk_live_abc", "", "undefined"])("refuses the key %j", (key) => {
    vi.stubEnv("STRIPE_SECRET_KEY", key);
    expect(() => getStripeServer()).toThrow();
    expect(getPaymentProvider()).toBeNull();
  });

  it("accepts a test key", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_placeholder");
    expect(getPaymentProvider()?.mode).toBe("test");
  });

  it("does not keep using an earlier test key after the key changes", () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_placeholder");
    getStripeServer();
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_abc");
    expect(() => getStripeServer()).toThrow();
  });
});

describe("a checkout page", () => {
  const create = vi.fn(async (_params: Stripe.Checkout.SessionCreateParams, _options?: unknown) => ({ id: "cs_1", url: "https://checkout.test/cs_1" }));
  const provider = new StripeTestProvider({ checkout: { sessions: { create } } } as unknown as Stripe);
  const input = { ref: "ref-1", orgId: "org-1", accountId: "acct_alpha", amountCents: 10_000, title: "Fall dues", returnPath: "/payments", purpose: "dues" as const };

  it("returns to the app's own address, never to 'undefined'", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://touse.example/");
    await provider.createCheckout(input);
    const [params] = create.mock.calls[0];
    expect(params.success_url).toBe("https://touse.example/payments?success=1&checkout=ref-1");
    expect(params.cancel_url).toBe("https://touse.example/payments?cancelled=1");
  });

  it("pays the chapter's own account and takes the platform fee", async () => {
    create.mockClear();
    await provider.createCheckout(input);
    const [params, options] = create.mock.calls[0];
    expect(params.payment_intent_data).toMatchObject({ application_fee_amount: 25, transfer_data: { destination: "acct_alpha" } });
    expect(params.metadata).toMatchObject({ checkoutRef: "ref-1", orgId: "org-1" });
    expect(options).toEqual({ idempotencyKey: "checkout:ref-1" });
  });

  it("for a donation is card only and keeps the gift's details", async () => {
    create.mockClear();
    await provider.createCheckout({ ...input, purpose: "donation", returnPath: "/donate/food-drive", details: { type: "philanthropy", donorEmail: "pat@test.local", orgId: "someone-else" } });
    const [params] = create.mock.calls[0];
    expect(params.payment_method_types).toEqual(["card"]);
    expect(params.metadata).toMatchObject({ type: "philanthropy", donorEmail: "pat@test.local", orgId: "org-1" });
    expect(params.success_url).toContain("/donate/food-drive?success=1");
  });

  it("will not start without an account", async () => {
    await expect(provider.createCheckout({ ...input, accountId: "" })).rejects.toThrow();
  });
});

describe("what a checkout's state means", () => {
  const session = (over: Record<string, unknown>, intent: Record<string, unknown> = {}) => checkoutStateFromSession({
    id: "cs_1", status: "complete", payment_status: "paid", amount_total: 10_000, created: 1_800_000_000, metadata: { checkoutRef: "ref-1", orgId: "org-1" },
    payment_intent: { id: "pi_1", status: "succeeded", transfer_data: { destination: "acct_alpha" }, latest_charge: { receipt_url: "https://r.test", amount_refunded: 0, disputed: false }, ...intent },
    ...over,
  } as unknown as Stripe.Checkout.Session);

  it("paid", () => {
    expect(session({})).toMatchObject({ id: "cs_1", ref: "ref-1", status: "paid", amountCents: 10_000, paymentRef: "pi_1", destination: "acct_alpha", receiptUrl: "https://r.test" });
  });
  it("a bank payment is processing until it clears", () => {
    expect(session({ payment_status: "unpaid" }, { status: "processing" }).status).toBe("processing");
  });
  it("a bank payment that bounced has failed", () => {
    expect(session({ payment_status: "unpaid" }, { status: "requires_payment_method" }).status).toBe("failed");
  });
  it("open and expired", () => {
    expect(session({ status: "open", payment_status: "unpaid", payment_intent: null }).status).toBe("open");
    expect(session({ status: "expired", payment_status: "unpaid", payment_intent: null }).status).toBe("expired");
  });
});

describe("notices", () => {
  const sign = (body: string, secret = "whsec_placeholder") => Stripe.webhooks.generateTestHeaderString({ payload: body, secret });
  const event = (type: string, object: object, livemode = false) => JSON.stringify({ id: "evt_1", object: "event", type, livemode, data: { object } });

  it("reads a signed notice and refuses a forged one", () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_placeholder");
    const body = event("checkout.session.completed", { id: "cs_1" });
    expect(readStripeNotice(body, sign(body))).toEqual({ id: "evt_1", livemode: false, type: "checkout", checkoutId: "cs_1" });
    expect(() => readStripeNotice(body, sign(body, "whsec_other"))).toThrow();
  });

  it("marks a notice about real money as live", () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_placeholder");
    const body = event("checkout.session.completed", { id: "cs_1" }, true);
    expect(readStripeNotice(body, sign(body)).livemode).toBe(true);
  });
});
