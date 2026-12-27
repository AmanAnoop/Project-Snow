import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMoneyDb, moneyClient, ORG, ORG2, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
let provider: PretendProvider;
let notice: Record<string, unknown> = {};
/** When set, the first save made straight to a campaign's total waits for this. */
let slowTotal: Promise<unknown> | null = null;
function client() {
  const real = moneyClient(db);
  return {
    ...real,
    from(table: string) {
      const query = real.from(table);
      const { update, then } = query;
      query.update = (values) => {
        const wait = table === "philanthropy_campaigns" ? slowTotal : null;
        if (wait) { slowTotal = null; query.then = (ok, no) => wait.then(() => then(ok, no)); }
        return update(values);
      };
      return query;
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client(), createServiceClient: async () => client() }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
vi.mock("@/lib/integrations", () => ({ isStripeConfigured: () => true, warmIntegrationSecrets: async () => {} }));
vi.mock("@/lib/payments/provider", () => ({
  getPaymentProvider: () => provider,
  loadPaymentProvider: async () => provider,
}));
vi.mock("@/lib/payments/stripe-test", () => ({ readStripeNotice: () => notice }));

import { POST as donateByCard } from "@/app/api/philanthropy/checkout/route";
import { POST as donateCash } from "@/app/api/philanthropy/donate/route";
import { POST as webhook } from "@/app/api/stripe/webhook/route";
import { PretendProvider } from "@/lib/payments/pretend";
import { createPhilanthropyCheckout } from "@/lib/stripe";

const CAMPAIGN = "55555555-5555-4555-8555-555555555555";
const OTHER_CAMPAIGN = "55555555-5555-4555-8555-666666666666";
const post = (body: unknown) => new Request("https://t.test/api", { method: "POST", body: JSON.stringify(body), headers: { "stripe-signature": "good" } });
const donate = (extra: Partial<Parameters<typeof createPhilanthropyCheckout>[0]> = {}) => createPhilanthropyCheckout({
  campaignId: CAMPAIGN, orgId: ORG, campaignTitle: "Food drive", amount: 25, slug: "food-drive", donorName: "Pat Doe", donorEmail: "pat@test.local",
  message: "Good luck", isAnonymous: false, connectedAccountId: "acct_alpha", ...extra,
});
const send = (checkoutId: string) => { notice = { id: "evt_1", livemode: false, type: "checkout", checkoutId }; return webhook(post({})); };
const pages = async () => (await provider.listCheckouts(new Date(0))).length;
const campaign = () => rows(db, "philanthropy_campaigns")[0];

beforeEach(() => {
  db = createMoneyDb();
  slowTotal = null;
  seedReadyChapter(db);
  rows(db, "organizations").push({ id: ORG2, name: "Beta", stripe_account_id: "acct_beta", settings: {} });
  rows(db, "philanthropy_campaigns").push(
    { id: CAMPAIGN, org_id: ORG, title: "Food drive", is_active: true, public_page_slug: "food-drive", raised_amount: 0 },
    { id: OTHER_CAMPAIGN, org_id: ORG2, title: "Beta drive", is_active: true, public_page_slug: "beta-drive", raised_amount: 0 },
  );
  const ready = { chargesEnabled: true, detailsSubmitted: true };
  provider = new PretendProvider({ acct_alpha: ready, acct_beta: ready });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("opening a card donation", () => {
  it.each([
    ["the platform", () => { rows(db, "platform_settings")[0].value = { mode: "off" }; }],
    ["the chapter", () => { rows(db, "org_payment_settings")[0].mode = "off"; }],
  ])("is refused by the helper itself while %s has card payments off", async (_who, turnOff) => {
    turnOff();
    await expect(donate()).rejects.toThrow(/card payments/i);
    expect(await pages()).toBe(0);
  });

  it("is refused on the live site, where a test card would count as a real gift", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    await expect(donate()).rejects.toThrow(/test mode/);
    expect(await pages()).toBe(0);
  });

  it("is refused before the $1 test has passed", async () => {
    rows(db, "org_payment_settings")[0].rehearsal_passed_at = null;
    await expect(donate()).rejects.toThrow(/\$1 test/);
    expect(await pages()).toBe(0);
  });

  it("never pays into another chapter's account", async () => {
    await expect(donate({ connectedAccountId: "acct_beta" })).rejects.toThrow(/chapter's own/);
    expect(await pages()).toBe(0);
  });

  it("never collects for another chapter's campaign, or one that is closed", async () => {
    await expect(donate({ campaignId: OTHER_CAMPAIGN })).rejects.toThrow(/campaign/i);
    campaign().is_active = false;
    await expect(donate()).rejects.toThrow(/campaign/i);
    expect(await pages()).toBe(0);
  });

  it("pays the chapter's own account when everything is ready", async () => {
    const page = await donate();
    expect(page.url).toMatch(/^https:/);
    expect(await provider.getCheckout(page.id)).toMatchObject({ destination: "acct_alpha", amountCents: 2500 });
  });

  it("tells the donor why, but never the provider's own words", async () => {
    Object.assign(campaign(), { start_date: "2099-01-01" });
    const early = await donateByCard(post({ campaignId: CAMPAIGN, amount: 25 }));
    expect(early.status).toBe(409);
    expect((await early.json()).error).toBe("This campaign is not open for donations.");
    campaign().start_date = null;
    vi.spyOn(provider, "createCheckout").mockRejectedValue(new Error("No such destination: 'acct_alpha'"));
    const broken = await donateByCard(post({ campaignId: CAMPAIGN, amount: 25 }));
    expect(broken.status).toBe(500);
    expect((await broken.json()).error).toBe("The payment page didn't open. Nothing was charged. Try again.");
  });

  it("answers the donor with a plain reason while off", async () => {
    rows(db, "platform_settings")[0].value = { mode: "off" };
    const res = await donateByCard(post({ campaignId: CAMPAIGN, amount: 25 }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("Card payments are turned off on TouseOS for now.");
  });
});

describe("the campaign's dates", () => {
  // Open March 10 to 12 in New York, where the day starts at 04:00 UTC.
  const cases: Array<[string, boolean]> = [
    ["2026-03-10T03:59:59Z", false], ["2026-03-10T04:00:00Z", true], ["2026-03-13T03:59:59Z", true], ["2026-03-13T04:00:00Z", false],
  ];
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    rows(db, "organizations")[0].timezone = "America/New_York";
    Object.assign(campaign(), { start_date: "2026-03-10", end_date: "2026-03-12" });
    rows(db, "org_members").push({ id: "chair", org_id: ORG, user_id: "u-chair", role: "philanthropy_chair", status: "active" });
    db.userId = "u-chair";
  });
  afterEach(() => { vi.useRealTimers(); });

  it.each(cases)("at %s a card page opens: %s", async (now, open) => {
    vi.setSystemTime(new Date(now));
    if (open) expect((await donate()).url).toMatch(/^https:/);
    else await expect(donate()).rejects.toThrow("This campaign is not open for donations.");
    expect(await pages()).toBe(open ? 1 : 0);
  });

  it.each(cases)("at %s a cash gift is recorded: %s", async (now, open) => {
    vi.setSystemTime(new Date(now));
    const res = await donateCash(post({ campaignId: CAMPAIGN, amount: 25 }));
    expect(res.status).toBe(open ? 201 : 409);
    expect(rows(db, "donations")).toHaveLength(open ? 1 : 0);
    expect(campaign().raised_amount).toBe(open ? 25 : 0);
  });
});

describe("recording a cash gift", () => {
  const as = (role: string, status = "active") => {
    rows(db, "org_members").push({ id: "m-giver", org_id: ORG, user_id: "u-giver", role, status });
    db.userId = "u-giver";
  };
  const give = (extra: object = {}) => donateCash(post({ campaignId: CAMPAIGN, amount: 25, donorName: "Pat", ...extra }));

  it.each(["owner", "president", "vice_president", "treasurer", "philanthropy_chair"])("a %s records it, and the answer has the new total", async (role) => {
    as(role);
    rows(db, "donations").push({ id: "card", campaign_id: CAMPAIGN, org_id: ORG, amount: 10 });
    const res = await give();
    expect(res.status).toBe(201);
    expect((await res.json()).raisedAmount).toBe(35);
  });

  it.each([["general_member", "active", 403], ["treasurer", "suspended", 403]])("a %s who is %s can't", async (role, status, code) => {
    as(role, status);
    expect((await give()).status).toBe(code);
    expect(rows(db, "donations")).toHaveLength(0);
  });

  it("nor can another chapter's officer, or someone signed out", async () => {
    as("treasurer");
    expect((await give({ campaignId: OTHER_CAMPAIGN })).status).toBe(403);
    db.userId = null as never;
    expect((await give()).status).toBe(401);
    expect(rows(db, "donations")).toHaveLength(0);
  });

  it("says so plainly when it wasn't saved", async () => {
    as("treasurer");
    db.failOn.add("rpc.record_offline_donation");
    const res = await give();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("The gift wasn't recorded. Try again.");
    expect(campaign().raised_amount).toBe(0);
  });
});

describe("recording a card donation", () => {
  async function paid() {
    const { id } = await donate();
    provider.pay(id);
    return id;
  }

  it("the notice records it once, even when it arrives twice at the same moment", async () => {
    const id = await paid();
    const answers = await Promise.all([send(id), send(id)]);
    expect(answers.map((a) => a.status)).toEqual([200, 200]);
    expect(rows(db, "donations")).toHaveLength(1);
    expect(rows(db, "donations")[0]).toMatchObject({ campaign_id: CAMPAIGN, org_id: ORG, amount: 25, donor_name: "Pat Doe", donor_email: "pat@test.local", message: "Good luck" });
    expect(campaign().raised_amount).toBe(25);
    expect(rows(db, "audit_logs").filter((a) => a.action === "donation_received")).toHaveLength(1);
  });

  it("still records a gift that was under way when card payments were turned off", async () => {
    const id = await paid();
    rows(db, "platform_settings")[0].value = { mode: "off" };
    rows(db, "org_payment_settings")[0].mode = "off";
    expect((await send(id)).status).toBe(200);
    expect(rows(db, "donations")).toHaveLength(1);
  });

  it("still records it after the chapter moves to a new account", async () => {
    const id = await paid();
    rows(db, "organizations")[0].stripe_account_id = "acct_alpha_new";
    expect((await send(id)).status).toBe(200);
    expect(rows(db, "donations")).toHaveLength(1);
  });

  it("two different gifts at the same moment are both in the total", async () => {
    const [first, second] = [await paid(), await paid()];
    // The first gift has added up the campaign but is slow to save the total.
    let release = () => {};
    slowTotal = new Promise<void>((done) => { release = done; });
    const slow = send(first);
    await new Promise((done) => setTimeout(done, 5));
    expect((await send(second)).status).toBe(200);
    release();
    expect((await slow).status).toBe(200);
    expect(rows(db, "donations")).toHaveLength(2);
    expect(campaign().raised_amount).toBe(50);
  });

  it("is recorded once where old donations are already doubled, and those are left alone", async () => {
    for (const id of ["old-1", "old-2"]) rows(db, "donations").push({ id, campaign_id: CAMPAIGN, org_id: ORG, amount: 10, stripe_payment_intent_id: "pi_old" });
    const id = await paid();
    await Promise.all([send(id), send(id), send(id)]);
    expect(rows(db, "donations").map((d) => d.id).slice(0, 2)).toEqual(["old-1", "old-2"]);
    expect(rows(db, "donations")).toHaveLength(3);
    expect(campaign().raised_amount).toBe(45);
  });

  it("a save that fails leaves nothing behind, and the next notice records it", async () => {
    const id = await paid();
    db.failOn.add("rpc.record_card_donation");
    expect((await send(id)).status).toBe(500);
    expect(rows(db, "donations")).toHaveLength(0);
    db.failOn.clear();
    expect((await send(id)).status).toBe(200);
    expect(rows(db, "donations")).toHaveLength(1);
    expect(campaign().raised_amount).toBe(25);
  });

  it("refuses money that went to a different account", async () => {
    const { id } = await donate();
    provider.pay(id, { destination: "acct_beta" });
    expect((await send(id)).status).toBe(500);
    expect(rows(db, "donations")).toHaveLength(0);
    expect(campaign().raised_amount).toBe(0);
  });

  it("refuses a gift that names one chapter and another chapter's account or campaign", async () => {
    const base = { type: "philanthropy", orgId: ORG, campaignId: CAMPAIGN, stripeDestination: "acct_alpha" };
    provider.addUnknown({ id: "cs_a", destination: "acct_beta", metadata: { ...base, stripeDestination: "acct_beta" } });
    provider.addUnknown({ id: "cs_b", destination: "acct_alpha", metadata: { ...base, campaignId: OTHER_CAMPAIGN } });
    expect((await send("cs_a")).status).toBe(500);
    expect((await send("cs_b")).status).toBe(500);
    expect(rows(db, "donations")).toHaveLength(0);
  });
});
