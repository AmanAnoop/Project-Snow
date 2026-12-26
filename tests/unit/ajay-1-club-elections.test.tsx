// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  rpc: vi.fn(),
  tables: {} as Record<string, unknown[]>,
  touched: [] as string[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: mock.rpc,
    from(table: string) {
      mock.touched.push(table);
      const result = { data: mock.tables[table] ?? [], error: null };
      const query = {
        select: () => query, eq: () => query, in: () => query, order: () => query,
        single: async () => ({ data: result.data[0] ?? null, error: null }),
        then: (done: (value: typeof result) => unknown) => Promise.resolve(result).then(done),
      };
      return query;
    },
  }),
}));
vi.mock("@/hooks/use-org", () => ({
  useOrg: () => ({ orgId: "org-1", orgType: "general_org", role: "general_member" }),
}));

import { GET } from "@/app/api/club/elections/route";
import { POST as vote } from "@/app/api/club/elections/vote/route";
import ClubElectionsPage from "@/app/(app)/club/elections/page";

const ballot = (fields: object) => vote(new Request("https://t.test/api/club/elections/vote", {
  method: "POST", body: JSON.stringify({ orgId: "org-1", electionId: "e1", candidateId: "c1", ...fields }),
}));

beforeEach(() => {
  mock.touched = [];
  mock.tables = {
    org_members: [{ organizations: { type: "general_org" } }],
    club_elections: [
      { id: "e1", title: "President", position: "President", description: null, status: "open" },
      { id: "e2", title: "Treasurer", position: "Treasurer", description: null, status: "closed" },
    ],
    club_election_candidates: [
      { id: "c1", election_id: "e1", display_name: "Avery", statement: null, member_id: null },
      { id: "c2", election_id: "e2", display_name: "Blake", statement: null, member_id: null },
    ],
  };
  mock.rpc.mockReset().mockImplementation(async (name: string) => {
    if (name === "club_election_results") return { data: [{ election_id: "e2", candidate_id: "c2", votes: 3 }], error: null };
    if (name === "my_club_votes") return { data: [{ election_id: "e1", candidate_id: "c1" }], error: null };
    return { data: null, error: null };
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("club election routes", () => {
  it("casts the vote through the database function, with no voter in the request", async () => {
    const res = await ballot({ voterUserId: "someone-else" });
    expect(res.status).toBe(200);
    expect(mock.rpc).toHaveBeenCalledWith("cast_club_vote", { p_election_id: "e1", p_candidate_id: "c1" });
    expect(mock.touched).not.toContain("club_election_votes");
  });

  it("passes on why a vote was refused", async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "This election isn't open for voting." } });
    const res = await ballot({});
    expect([res.status, (await res.json()).error]).toEqual([400, "This election isn't open for voting."]);
  });

  it("returns counts for closed elections only, and never reads ballots", async () => {
    const body = await (await GET(new Request("https://t.test/api/club/elections?org_id=org-1"))).json();
    expect(body.elections.map((e: { candidates: { votes: number | null }[] }) => e.candidates[0].votes)).toEqual([null, 3]);
    expect(body.elections.map((e: { myVoteCandidateId: string | null }) => e.myVoteCandidateId)).toEqual(["c1", null]);
    expect(mock.touched).not.toContain("club_election_votes");
  });

  it("says so when elections can't be loaded, instead of showing no votes", async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "down" } });
    expect((await GET(new Request("https://t.test/api/club/elections?org_id=org-1"))).status).toBe(500);
  });
});

describe("the elections page", () => {
  it("shows a count once an election closes, and says votes are secret until then", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.startsWith("/api/club/elections")
      ? GET(new Request("https://t.test" + url))
      : Response.json([])));
    render(<ClubElectionsPage />);
    expect(await screen.findByText("Avery")).toBeTruthy();
    expect(screen.getByText("3 votes")).toBeTruthy();
    expect(screen.getAllByText(/^\d+ votes?$/)).toHaveLength(1);
    expect(screen.getByText(/Votes are secret/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Your vote" })).toBeTruthy();
  });
});
