import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { tallyBidVote } from "@/lib/recruitment-vote";

const ORG = "11111111-1111-4111-8111-111111111111";
const VOTE = "33333333-3333-4333-8333-333333333333";
const PNM = "22222222-2222-4222-8222-222222222222";
let db: FakeDb;
/** What the database counts as it closes: a ballot that arrived after the route's own count. */
const recorded = { outcome: "failed", yes_count: 2, no_count: 2, abstain_count: 0, eligible_count: 5 };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const client = fakeClient(db, "user");
    return {
      ...client,
      rpc: async (fn: string, args: Record<string, unknown>) =>
        fn === "pnm_bid_vote_counts" ? { data: [{ yes_votes: 2, no_votes: 1, abstain_votes: 0, eligible_voters: 5 }], error: null } : client.rpc(fn, args),
      from: (table: string) => {
        const query = client.from(table);
        if (table !== "pnm_bid_votes") return query;
        const update = query.update.bind(query);
        query.update = (values) => update({ ...values, ...recorded });
        return query;
      },
    };
  },
  createServiceClient: async () => fakeClient(db, "service"),
}));
vi.mock("@/lib/activity", () => ({ logActivity: async () => {} }));
import { PATCH } from "@/app/api/pnm/bid-votes/route";

beforeEach(() => {
  db = createFakeDb();
  db.tables = {
    org_members: [{ org_id: ORG, user_id: "u1", role: "president", status: "active" }],
    organizations: [{ id: ORG, type: "fraternity", settings: {} }],
    pnm_leads: [{ id: PNM, org_id: ORG, stage: "met" }],
    pnm_bid_votes: [{ id: VOTE, org_id: ORG, pnm_id: PNM, status: "open", threshold_numerator: 2, threshold_denominator: 3 }],
  };
});

describe("closing while votes arrive", () => {
  it("reports the result the database recorded, and moves nobody on a count that changed", async () => {
    const res = await PATCH(new Request("http://t.test/api", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ orgId: ORG, voteId: VOTE, action: "close" }) }));
    const body = await res.json();
    expect([body.outcome, body.tally.yes, body.tally.no, body.moved]).toEqual(["failed", 2, 2, false]);
    expect(db.tables.pnm_leads[0].stage).toBe("met");
  });
});

describe("a tie", () => {
  it("passes only where half is enough", () => {
    const tie = { yes: 3, no: 3, abstain: 1 };
    expect(tallyBidVote(tie, { numerator: 1, denominator: 2 }).passed).toBe(true);
    expect(tallyBidVote(tie, { numerator: 2, denominator: 3 }).passed).toBe(false);
  });
});
