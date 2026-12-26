import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ grants: [] as string[], checkFails: false, writes: [] as string[] }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async (_name: string, args: { p_permission: string }) => mock.checkFails
      ? { data: null, error: { message: "down" } }
      : { data: mock.grants.includes(args.p_permission), error: null },
    from(table: string) {
      const write = (op: string) => () => { mock.writes.push(`${table}.${op}`); return query; };
      const row = table === "org_members" ? { organizations: { type: "club_sports" } } : { id: "row" };
      const query = {
        select: () => query, eq: () => query,
        insert: write("insert"), update: write("update"), upsert: write("upsert"), delete: write("delete"),
        single: async () => ({ data: row, error: null }),
        then: (done: (value: { data: object[]; error: null }) => unknown) => Promise.resolve({ data: [row], error: null }).then(done),
      };
      return query;
    },
  }),
}));

import { PATCH as editTrip } from "@/app/api/sports/travel/[tripId]/route";
import { POST as saveCosts } from "@/app/api/sports/travel/[tripId]/costs/route";
import { POST as saveRoster } from "@/app/api/sports/travel/[tripId]/roster/route";

const ctx = { params: Promise.resolve({ tripId: "trip-1" }) };
const send = (body: object) => new Request("https://t.test/api/sports/travel/trip-1", { method: "POST", body: JSON.stringify({ orgId: "org-1", ...body }) });
const paths = [
  ["trip details", () => editTrip(send({ status: "confirmed" }), ctx)],
  ["trip costs", () => saveCosts(send({ playerCount: 2, subsidy: 0, lineItems: [{ category: "gas", amount: 40 }] }), ctx)],
  ["trip roster", () => saveRoster(send({ memberId: "m1", action: "add" }), ctx)],
] as const;

beforeEach(() => { mock.grants = []; mock.checkFails = false; mock.writes = []; });

// The database half of the same rule is in ajay_1_team_equipment_trips.test.sql.
describe.each(paths)("%s", (_name, call) => {
  it("saves for a seat with the travel permission, whatever the person's role", async () => {
    mock.grants = ["manage_travel"];
    expect((await call()).status).toBe(200);
    expect(mock.writes.length).toBeGreaterThan(0);
  });
  it("refuses someone who only edits the roster, and writes nothing", async () => {
    mock.grants = ["edit_roster", "view_roster"];
    expect((await call()).status).toBe(403);
    expect(mock.writes).toEqual([]);
  });
  it("writes nothing when access can't be checked", async () => {
    mock.checkFails = true;
    expect((await call()).status).toBe(503);
    expect(mock.writes).toEqual([]);
  });
});
