// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ALL_ROLES, checkRouteAccess, ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const client = fakeClient(db, "user");
    // The counts have their own database tests.
    return { ...client, rpc: async (fn: string, args: Record<string, unknown>) => (fn === "pnm_bid_vote_counts" ? { data: [{ yes_votes: 2, no_votes: 1, abstain_votes: 0, eligible_voters: 5 }], error: null } : client.rpc(fn, args)) };
  },
  createServiceClient: async () => fakeClient(db, "service"),
}));
vi.mock("@/lib/activity", () => ({ logActivity: async () => {} }));
import { GET, PATCH, POST } from "@/app/api/pnm/bid-votes/route";
import { BidVotesPanel } from "@/components/pnm/bid-votes-panel";

const PNM = "22222222-2222-4222-8222-222222222222";
const VOTE = "33333333-3333-4333-8333-333333333333";
const vote = { id: VOTE, org_id: ORG, pnm_id: PNM, pnm_name: "Recruit", eligibility: "members", threshold_numerator: 2, threshold_denominator: 3, status: "open", opened_at: "2027-01-02T10:00:00Z" };
function reset(): FakeDb {
  db = createFakeDb();
  db.tables = { pnm_leads: [{ id: PNM, org_id: ORG, stage: "met" }], pnm_bid_votes: [{ ...vote }], pnm_bid_ballots: [] };
  return db;
}
beforeEach(() => { reset(); });

const leads: RoleName[] = ["owner", "president", "recruitment_chair"];
const routes: RouteAccess[] = [
  { name: "open a bid vote", roles: leads, seats: ["manage_recruitment"], writes: ["pnm_bid_votes"], call: () => POST(request("POST", { orgId: ORG, pnmId: PNM })) },
  { name: "close a bid vote", roles: leads, seats: ["manage_recruitment"], writes: ["pnm_bid_votes"], call: () => PATCH(request("PATCH", { orgId: ORG, voteId: VOTE, action: "close" })) },
  { name: "read bid votes", roles: ALL_ROLES, seats: [], anyMember: true, call: () => GET(request("GET", undefined, `?org_id=${ORG}`)) },
];
describe.each(routes)("$name", (route) => checkRouteAccess(route, reset));

describe("who sees the counts", () => {
  const read = async () => (await GET(request("GET", undefined, `?org_id=${ORG}`))).json();

  it("is whoever manages recruitment, by role or seat", async () => {
    const seen: RoleName[] = [];
    for (const role of ALL_ROLES) {
      signInAs(reset(), role);
      const body = await read();
      if (body.isLead) seen.push(role);
      expect(Boolean(body.votes[0].tally), role).toBe(body.isLead);
    }
    expect(seen.sort()).toEqual([...leads].sort());
    signInAs(reset(), "general_member");
    db.seats = ["manage_recruitment"];
    expect((await read()).votes[0].tally).toMatchObject({ yes: 2, no: 1, eligible: 5 });
  });

  it("asks to try again when that can't be checked", async () => {
    signInAs(db, "president");
    db.failOn.add("rpc.has_permission");
    expect((await GET(request("GET", undefined, `?org_id=${ORG}`))).status).toBe(503);
  });
});

describe("the bid vote page", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("says when the votes didn't load, and tries again", async () => {
    let answer: () => Promise<Response> = async () => { throw new TypeError("offline"); };
    vi.stubGlobal("fetch", vi.fn(() => answer()));
    render(<BidVotesPanel orgId={ORG} timeZone="America/Chicago" leads={[]} />);
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't load the bid votes.");
    expect(screen.queryByText("No open bid votes")).toBeNull();
    answer = async () => Response.json({ votes: [], isLead: false });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("No open bid votes")).toBeTruthy());
    expect(screen.getByText(/Results are seen only by the people who manage recruitment/)).toBeTruthy();
  });
});
