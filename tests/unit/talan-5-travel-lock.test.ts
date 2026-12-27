import { beforeEach, describe, expect, it, vi } from "vitest";

// Which players may be confirmed is decided by the database (talan_5_travel_lock.test.sql).
// Here: the officer hears which thing is missing, and never the database's own words.
const state = vi.hoisted(() => ({ error: null as null | { code: string; message: string } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async () => ({ data: true, error: null }),
    from: (table: string) => {
      const query = {
        select: () => query, eq: () => query, update: () => query, upsert: () => query, delete: () => query,
        single: async () => (table === "org_members" ? { data: { organizations: { type: "club_sports" } }, error: null } : { data: state.error ? null : { id: "r1" }, error: state.error }),
        then: (done: (r: unknown) => unknown) => Promise.resolve({ data: null, error: state.error }).then(done),
      };
      return query;
    },
  }),
}));
import { POST } from "@/app/api/sports/travel/[tripId]/roster/route";
import { formTypesFor, templateTypeFor } from "@/lib/form-types";
import { SPORTS_WAIVER_TYPES } from "@/lib/sports-waiver-types";

const send = (body: object) => POST(new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: "o1", memberId: "m1", ...body }) }), { params: Promise.resolve({ tripId: "t1" }) });
beforeEach(() => { state.error = null; vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("confirming a player for a trip", () => {
  it("is refused with the reason", async () => {
    state.error = { code: "23514", message: "This player needs an emergency contact, with a phone number, before they can be confirmed." };
    const res = await send({ action: "update", confirmed: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(state.error.message);
  });
  it("works when nothing is missing", async () => {
    expect((await send({ action: "update", confirmed: true })).status).toBe(200);
  });
  it.each(["update", "add", "remove"])("a failure in %s is a plain sentence", async (action) => {
    state.error = { code: "XX000", message: 'relation "sports_travel_roster" does not exist' };
    const res = await send({ action });
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toMatch(/relation/);
  });
});

describe("the forms a team can publish", () => {
  it("include every waiver a player can be asked for, once each", () => {
    const team = formTypesFor("club_sports").map((t) => t.value);
    for (const waiver of SPORTS_WAIVER_TYPES) expect(team).toContain(waiver.key);
    expect(new Set(team).size).toBe(team.length);
    expect(formTypesFor("fraternity").map((t) => t.value)).not.toContain("travel_authorization");
  });
  it("make the travel template the authorization a trip needs", () => {
    expect(templateTypeFor("club_sports", "travel_form")).toBe("travel_authorization");
    expect(templateTypeFor("fraternity", "travel_form")).toBe("travel_form");
    expect(templateTypeFor("club_sports", "code_of_conduct")).toBe("code_of_conduct");
  });
});
