import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMoneyDb, moneyClient, ORG, ORG2, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => moneyClient(db),
  createServiceClient: async () => moneyClient(db),
}));
import { platformFeeCents } from "@/lib/payments/fee";
import { PretendProvider } from "@/lib/payments/pretend";
import { effectiveMode, loadCardPaymentStatus } from "@/lib/payments/switch";

const provider = () => new PretendProvider({ acct_alpha: { chargesEnabled: true, detailsSubmitted: true } });
beforeEach(() => { db = createMoneyDb(); seedReadyChapter(db); });
afterEach(() => vi.unstubAllEnvs());

describe("the payment switch", () => {
  it("uses the more careful of the platform and the chapter", () => {
    expect(effectiveMode("test", "test")).toBe("test");
    expect(effectiveMode("off", "test")).toBe("off");
    expect(effectiveMode("test", "off")).toBe("off");
    expect(effectiveMode("live", "test")).toBe("test");
  });

  it("cannot be live, even when both say live", () => {
    expect(effectiveMode("live", "live")).toBe("off");
  });

  it("reads anything missing or unknown as off", () => {
    expect(effectiveMode(undefined, "test")).toBe("off");
    expect(effectiveMode("test", "yes")).toBe("off");
  });

  it("lets a chapter that finished every step take card payments", async () => {
    expect(await loadCardPaymentStatus(ORG, { provider: provider() })).toMatchObject({ mode: "test", canPay: true, accountId: "acct_alpha" });
  });

  it.each([
    ["the platform is off", () => { db.tables.platform_settings = []; }],
    ["the chapter is off", () => { db.tables.org_payment_settings = []; }],
    ["the settings can't be read", () => { db.failOn.add("org_payment_settings.select"); }],
    ["there is no merchant account", () => { rows(db, "organizations")[0].stripe_account_id = null; }],
    ["another chapter has the same merchant account", () => { rows(db, "organizations").push({ id: ORG2, stripe_account_id: "acct_alpha", settings: {} }); }],
    ["the $1 test has not passed", () => { rows(db, "org_payment_settings")[0].rehearsal_passed_at = null; }],
    ["the $1 test passed on an older account", () => { rows(db, "org_payment_settings")[0].rehearsal_account_id = "acct_old"; }],
  ])("shows no card button when %s", async (_why, change) => {
    change();
    const status = await loadCardPaymentStatus(ORG, { provider: provider() });
    expect(status.canPay).toBe(false);
    expect(status.reason).toBeTruthy();
  });

  it("needs a provider, so a live key or no key means no card payments", async () => {
    expect((await loadCardPaymentStatus(ORG, { provider: null })).canPay).toBe(false);
  });

  it("asks the provider again before taking money", async () => {
    const paused = new PretendProvider({ acct_alpha: { chargesEnabled: false, detailsSubmitted: true } });
    expect((await loadCardPaymentStatus(ORG, { provider: paused, verify: true })).canPay).toBe(false);
  });

  it("on the live site, test cards can only be used for the $1 test, never to clear dues", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await loadCardPaymentStatus(ORG, { provider: provider() })).toMatchObject({ canPay: false, canRehearse: true });
  });
});

it("the platform fee is 0.25 percent and nothing in the settings changes it", () => {
  vi.stubEnv("PLATFORM_STRIPE_APPLICATION_FEE_PERCENT", "5");
  expect(platformFeeCents(10_000)).toBe(25);
  expect(platformFeeCents(100)).toBe(0);
});
