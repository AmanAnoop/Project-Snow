/**
 * Agent 04: gifts at the same moment, against a LOCAL Supabase (never
 * production). pgTAP runs on one connection, so it cannot show two gifts
 * racing; this sends real parallel requests.
 *
 *   AGENT04_LOCAL_SUPABASE_URL=http://127.0.0.1:54321 \
 *   AGENT04_LOCAL_SERVICE_KEY=<local service_role key> \
 *   npx vitest run tests/unit/04-donations-local-db.test.ts
 *
 * Skipped when those are not set. Refuses anything but 127.0.0.1 / localhost.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";

const URL_ = process.env.AGENT04_LOCAL_SUPABASE_URL ?? "";
const KEY = process.env.AGENT04_LOCAL_SERVICE_KEY ?? "";
const enabled = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(URL_) && Boolean(KEY);

describe.skipIf(!enabled)("card donations at the same moment", () => {
  const service = createClient(enabled ? URL_ : "http://127.0.0.1", KEY || "unused", { auth: { persistSession: false } });
  const org = randomUUID();
  const campaign = randomUUID();
  const tag = org.slice(0, 8);
  const give = (n: number | string, cents = 100) => service.rpc("record_card_donation", {
    p_org: org, p_campaign: campaign, p_account: `acct_${tag}`, p_checkout_id: `cs_${tag}_${n}`, p_payment_ref: `pi_${tag}_${n}`,
    p_amount_cents: cents, p_donor_name: "Pat", p_donor_email: null, p_message: null, p_anonymous: false,
  });
  const raised = async () => Number((await service.from("philanthropy_campaigns").select("raised_amount").eq("id", campaign).single()).data?.raised_amount);
  const gifts = async () => (await service.from("donations").select("id", { count: "exact", head: true }).eq("campaign_id", campaign)).count;

  beforeAll(async () => {
    const made = await service.from("organizations").insert({
      id: org, name: `Donations ${tag}`, type: "fraternity", invite_code: `D${tag}`, join_slug: `donations-${tag}`, stripe_account_id: `acct_${tag}`,
    });
    if (made.error) throw made.error;
    const opened = await service.from("philanthropy_campaigns").insert({ id: campaign, org_id: org, title: "Food drive", is_active: true });
    if (opened.error) throw opened.error;
  });
  afterAll(async () => { await service.from("organizations").delete().eq("id", org); });

  it("forty different gifts are all recorded and all in the total", async () => {
    const answers = await Promise.all(Array.from({ length: 40 }, (_, i) => give(i)));
    expect(answers.map((a) => a.error)).toEqual(answers.map(() => null));
    expect(await gifts()).toBe(40);
    expect(await raised()).toBe(40);
  });

  it("one gift reported twenty times is recorded once", async () => {
    const answers = await Promise.all(Array.from({ length: 20 }, () => give("same", 500)));
    expect(answers.map((a) => a.error)).toEqual(answers.map(() => null));
    expect(answers.filter((a) => (a.data as { recorded: boolean }).recorded)).toHaveLength(1);
    expect(await gifts()).toBe(41);
    expect(await raised()).toBe(45);
  });
});
