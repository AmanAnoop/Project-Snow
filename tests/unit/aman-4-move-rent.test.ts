import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  describeRent,
  rentChangeForMove,
  rentTerms,
  stayMovedFrom,
  type StayForMove,
} from "@/lib/housing-charges";

type Row = Record<string, unknown>;
const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const OLD_ROOM = "22222222-2222-4222-8222-222222222222";
const NEW_ROOM = "33333333-3333-4333-8333-333333333333";
const MEMBER = "44444444-4444-4444-8444-444444444444";
const STAY = "55555555-5555-4555-8555-555555555555";

/** A small stand-in for the Supabase client: the filters this route uses, on in-memory rows. */
let tables: Record<string, Row[]>;
let signedIn: string | null;
let inserts: Row[];
let updates: Row[];
function fakeSupabase() {
  return {
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: signedIn } : null } }) },
    from(table: string) {
      const tests: Array<(r: Row) => boolean> = [];
      let insert: Row | null = null;
      const field = (r: Row, c: string) => {
        if (!c.includes(".")) return r[c];
        const [rel, col] = c.split(".");
        return (r[rel] as Row | undefined)?.[col];
      };
      const run = () => {
        if (updates.length && !insert) return { data: (tables[table] ?? []).filter((r) => tests.every((t) => t(r))), error: null };
        if (insert) {
          const row = { id: `new-${inserts.length + 1}`, ...insert };
          inserts.push(row);
          return { data: [row], error: null };
        }
        return { data: (tables[table] ?? []).filter((r) => tests.every((t) => t(r))), error: null };
      };
      const q = {
        select: () => q,
        insert: (v: Row) => { insert = v; return q; },
        update: (v: Row) => { updates.push(v); return q; },
        eq: (c: string, v: unknown) => { tests.push((r) => field(r, c) === v); return q; },
        lt: (c: string, v: string) => { tests.push((r) => typeof field(r, c) === "string" && (field(r, c) as string) < v); return q; },
        or: () => q,
        maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
        single: async () => ({ data: run().data[0] ?? null, error: null }),
        then: (resolve: (x: unknown) => unknown) => Promise.resolve(run()).then(resolve),
      };
      return q;
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeSupabase(),
  createServiceClient: async () => fakeSupabase(),
}));

import { PATCH, POST } from "@/app/api/housing/assignments/route";

const stay = (extra: Partial<StayForMove>): StayForMove => ({
  moveIn: "2027-01-01", moveOut: null, rentAmount: null, rentPeriod: "monthly", roomRent: 500, ...extra,
});

describe("rent for a move", () => {
  it("describes rent in plain words", () => {
    expect(describeRent(rentTerms(stay({})))).toBe("$500 a month");
    expect(describeRent(rentTerms(stay({ rentAmount: 2400, rentPeriod: "semester" })))).toBe("$2,400 a semester");
    expect(describeRent(rentTerms(stay({ rentPeriod: "semester" })))).toBe("$500 a month, charged each semester");
    expect(describeRent(rentTerms(stay({ roomRent: null })))).toBe("no rent");
  });

  it("a stay that ended in the month before the new one is a move; an older one isn't", () => {
    const old = stay({ moveOut: "2027-03-15" });
    expect(stayMovedFrom([old], "2027-03-16")).toBe(old);
    expect(stayMovedFrom([old], "2027-04-15")).toBe(old);
    expect(stayMovedFrom([old], "2027-04-17")).toBeNull();
    expect(stayMovedFrom([stay({})], "2027-03-16")).toBeNull();
  });

  it("picks the latest stay when there are several", () => {
    const earlier = stay({ moveOut: "2027-03-01" });
    const later = stay({ moveOut: "2027-03-10" });
    expect(stayMovedFrom([later, earlier], "2027-03-11")).toBe(later);
  });

  it("finds a change when the room's rent differs, and none when it's the same", () => {
    expect(rentChangeForMove(stay({}), stay({ roomRent: 650 }))?.message).toBe("Rent goes from $500 a month to $650 a month.");
    expect(rentChangeForMove(stay({}), stay({}))).toBeNull();
    expect(rentChangeForMove(stay({ rentAmount: 450 }), stay({ rentAmount: 450, roomRent: 900 }))).toBeNull();
    expect(rentChangeForMove(null, stay({ roomRent: 650 }))).toBeNull();
  });

  it("moving between rooms with no rent isn't a change", () => {
    expect(rentChangeForMove(stay({ roomRent: null }), stay({ rentAmount: 0 }))).toBeNull();
    expect(rentChangeForMove(stay({ rentAmount: 0 }), stay({ rentAmount: 0, rentPeriod: "semester" }))).toBeNull();
  });

  it("counts a switch between monthly and semester rent as a change", () => {
    expect(rentChangeForMove(stay({ rentAmount: 2400, rentPeriod: "semester" }), stay({}))?.message)
      .toBe("Rent goes from $2,400 a semester to $500 a month.");
  });
});

describe("assigning a room to someone who just moved out of another", () => {
  const officer = "u-officer";
  const asRole = (userId: string, role: string, status = "active", org = ORG) =>
    tables.org_members.push({ org_id: org, user_id: userId, role, status, organizations: { settings: {} } });
  const post = (body: Row) =>
    POST(new Request("https://t.test/api/housing/assignments", {
      method: "POST",
      body: JSON.stringify({ orgId: ORG, roomId: NEW_ROOM, memberId: MEMBER, moveIn: "2027-03-16", ...body }),
    }), { params: Promise.resolve({}) } as never);

  beforeEach(() => {
    signedIn = officer;
    inserts = [];
    updates = [];
    tables = {
      org_members: [],
      housing_rooms: [
        { id: OLD_ROOM, org_id: ORG, capacity: 1, room_number: "101", monthly_rent: 500 },
        { id: NEW_ROOM, org_id: ORG, capacity: 1, room_number: "102", monthly_rent: 650 },
      ],
      housing_assignments: [{
        id: "old", room_id: OLD_ROOM, member_id: MEMBER, move_in: "2027-01-01", move_out: "2027-03-15",
        rent_amount: null, rent_period: "monthly", housing_rooms: { org_id: ORG, monthly_rent: 500 },
      }],
    };
    asRole(officer, "treasurer");
  });

  it("refuses to change the rent without a confirmation, and says how it would change", async () => {
    const res = await post({});
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("Rent goes from $500 a month to $650 a month. Confirm the new rent or keep the old one.");
    expect(body.rentChange).toMatchObject({ from: { amount: 500, period: "monthly" }, to: { amount: 650, period: "monthly" } });
    expect(inserts).toEqual([]);
  });

  it("assigns the room once the new rent is confirmed", async () => {
    const res = await post({ confirmRentChange: true });
    expect(res.status).toBe(201);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ room_id: NEW_ROOM, member_id: MEMBER, rent_amount: null });
  });

  it("keeping the old rent needs no confirmation", async () => {
    const res = await post({ rentAmount: 500, rentPeriod: "monthly" });
    expect(res.status).toBe(201);
    expect(inserts[0]).toMatchObject({ rent_amount: 500 });
  });

  it("a first room, or one long after the last, isn't a move", async () => {
    tables.housing_assignments = [];
    expect((await post({})).status).toBe(201);
    tables.housing_assignments = [{
      id: "older", room_id: OLD_ROOM, member_id: MEMBER, move_in: "2026-08-01", move_out: "2026-12-15",
      rent_amount: null, rent_period: "monthly", housing_rooms: { org_id: ORG, monthly_rent: 500 },
    }];
    expect((await post({ memberId: MEMBER })).status).toBe(201);
  });

  it("only looks at stays in this chapter", async () => {
    tables.housing_assignments[0].housing_rooms = { org_id: OTHER_ORG, monthly_rent: 500 };
    expect((await post({})).status).toBe(201);
  });

  describe("changing the move-in date of a room already assigned", () => {
    const patch = (body: Row) =>
      PATCH(new Request("https://t.test/api/housing/assignments", {
        method: "PATCH",
        body: JSON.stringify({ orgId: ORG, id: STAY, ...body }),
      }), { params: Promise.resolve({}) } as never);

    beforeEach(() => {
      tables.housing_assignments.push({
        id: STAY, room_id: NEW_ROOM, member_id: MEMBER, move_in: "2027-05-01", move_out: null,
        rent_amount: null, rent_period: "monthly", housing_rooms: { org_id: ORG, monthly_rent: 650 },
      });
    });

    it("asks before a new date turns the stay into a move that changes rent", async () => {
      const res = await patch({ moveIn: "2027-03-16" });
      expect(res.status).toBe(409);
      expect((await res.json()).error).toMatch(/^Rent goes from \$500 a month to \$650 a month\./);
      expect(updates).toEqual([]);
    });

    it("saves the new date once the rent is confirmed", async () => {
      expect((await patch({ moveIn: "2027-03-16", confirmRentChange: true })).status).toBe(200);
      expect(updates).toEqual([{ move_in: "2027-03-16" }]);
    });

    it("a date that keeps it a move from the same room with the same rent needs nothing more", async () => {
      tables.housing_assignments[1].move_in = "2027-03-16";
      expect((await patch({ moveIn: "2027-03-20" })).status).toBe(200);
    });
  });

  it.each([
    ["a plain member", "general_member", "active", 403],
    ["a suspended treasurer", "treasurer", "suspended", 403],
  ] as const)("%s can't assign rooms or confirm rent", async (_who, role, status, code) => {
    tables.org_members = [];
    asRole(officer, role, status);
    expect((await post({ confirmRentChange: true })).status).toBe(code);
    expect(inserts).toEqual([]);
  });

  it("an officer from another chapter can't assign rooms here", async () => {
    tables.org_members = [];
    asRole(officer, "treasurer", "active", OTHER_ORG);
    expect((await post({ confirmRentChange: true })).status).toBe(403);
    expect(inserts).toEqual([]);
  });

  it("a signed-out person can't assign rooms", async () => {
    signedIn = null;
    expect((await post({ confirmRentChange: true })).status).toBe(401);
    expect(inserts).toEqual([]);
  });
});
