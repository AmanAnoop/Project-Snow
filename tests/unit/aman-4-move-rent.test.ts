import { beforeEach, describe, expect, it, vi } from "vitest";
import { can, type Permission, type RoleName } from "@/lib/permissions";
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
/** Runs just before a save, to stand in for someone else changing a price meanwhile. */
let meanwhile: (() => void) | null;

/** save_housing_stay (migration 289), its rent check included. The real one is tested in the database. */
async function saveHousingStay(args: { p_stay: Row; p_seen: Row | null }) {
  meanwhile?.();
  const { id, ...fields } = args.p_stay;
  const current = id ? tables.housing_assignments.find((r) => r.id === id) : null;
  const roomRentOf = (roomId: unknown) => tables.housing_rooms.find((r) => r.id === roomId)?.monthly_rent ?? null;
  if (args.p_seen) {
    const seen = args.p_seen as { room_rent: unknown; moved_from: { move_out: string; room_rent: unknown } | null };
    const old = seen.moved_from && tables.housing_assignments.find((r) => r.move_out === seen.moved_from!.move_out);
    const same = seen.room_rent === roomRentOf(current?.room_id ?? fields.room_id)
      && (!seen.moved_from || (old && (old.housing_rooms as Row).monthly_rent === seen.moved_from.room_rent));
    if (!same) return { data: null, error: { code: "PT409", details: "rent_changed", message: "The rent changed while this was being saved. Check it again." } };
  }
  if (id) { updates.push(fields); Object.assign(current!, fields); return { data: id, error: null }; }
  const row = { id: `new-${inserts.length + 1}`, ...fields };
  inserts.push(row);
  return { data: row.id, error: null };
}

/** has_permission() as the database answers it for this person: their role, and only while active. */
const hasPermission = (args: Row) => {
  const me = (tables.org_members ?? []).find((m) => m.org_id === args.p_org_id && m.user_id === signedIn && !["removed", "pending_invite", "suspended"].includes(String(m.status)));
  return { data: Boolean(me) && can(String(me!.role) as RoleName, args.p_permission as Permission), error: null };
};

function fakeSupabase() {
  return {
    rpc: async (name: string, args: never) => (name === "has_permission" ? hasPermission(args) : saveHousingStay(args)),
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
        order: () => q,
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

const monthly = (amount: number) => ({ amount, period: "monthly", fromRoom: true });
/** An officer's word on exactly these rents. */
const agreed = (from: number, to: number) => ({ confirmedRent: { from: monthly(from), to: monthly(to) } });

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
    meanwhile = null;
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
    const res = await post(agreed(500, 650));
    expect(res.status).toBe(201);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({ room_id: NEW_ROOM, member_id: MEMBER, rent_amount: null });
  });

  it("a yes without amounts, or to other amounts, isn't a confirmation", async () => {
    for (const body of [{ confirmRentChange: true }, agreed(500, 600), agreed(450, 650),
      { confirmedRent: { from: monthly(500), to: { amount: 650, period: "semester", fromRoom: true } } }]) {
      expect((await post(body)).status).toBe(409);
    }
    expect(inserts).toEqual([]);
  });

  it("asks again when the room's price changed while the officer was deciding", async () => {
    expect((await post({})).status).toBe(409);
    tables.housing_rooms[1].monthly_rent = 800;
    const res = await post(agreed(500, 650));
    expect(res.status).toBe(409);
    expect((await res.json()).rentChange).toMatchObject({ from: { amount: 500 }, to: { amount: 800 }, message: "Rent goes from $500 a month to $800 a month." });
    expect(inserts).toEqual([]);
    expect((await post(agreed(500, 800))).status).toBe(201);
  });

  it("asks again when the price changes in the moment between the check and the save", async () => {
    meanwhile = () => { tables.housing_rooms[1].monthly_rent = 800; };
    const res = await post(agreed(500, 650));
    expect(res.status).toBe(409);
    expect((await res.json()).rentChange.to.amount).toBe(800);
    expect(inserts).toEqual([]);
  });

  it("asks when keeping the old rent, if the old rent itself has changed", async () => {
    (tables.housing_assignments[0].housing_rooms as Row).monthly_rent = 550;
    const res = await post({ rentAmount: 500 });
    expect(res.status).toBe(409);
    expect((await res.json()).rentChange.message).toBe("Rent goes from $550 a month to $500 a month.");
  });

  it("gives up plainly when the price never settles", async () => {
    let price = 650;
    tables.housing_assignments[0].move_out = "2026-06-01";
    meanwhile = () => { tables.housing_rooms[1].monthly_rent = (price += 1); };
    const res = await post({});
    expect([res.status, (await res.json()).error]).toEqual([409, "This room's rent is being changed right now. Try again in a moment."]);
    expect(inserts).toEqual([]);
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
      expect((await patch({ moveIn: "2027-03-16", ...agreed(500, 650) })).status).toBe(200);
      expect(updates).toEqual([{ move_in: "2027-03-16" }]);
    });

    it("asks when the rent changes together with the date of a stay that is already a move", async () => {
      tables.housing_assignments[1].move_in = "2027-03-16";
      const res = await patch({ moveIn: "2027-03-20", rentAmount: 900 });
      expect(res.status).toBe(409);
      expect((await res.json()).error).toMatch(/^Rent goes from \$500 a month to \$900 a month\./);
      expect(updates).toEqual([]);
      expect((await patch({ moveIn: "2027-03-20", rentAmount: 900, confirmedRent: { from: monthly(500), to: { ...monthly(900), fromRoom: false } } })).status).toBe(200);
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
    expect((await post(agreed(500, 650))).status).toBe(code);
    expect(inserts).toEqual([]);
  });

  it("an officer from another chapter can't assign rooms here", async () => {
    tables.org_members = [];
    asRole(officer, "treasurer", "active", OTHER_ORG);
    expect((await post(agreed(500, 650))).status).toBe(403);
    expect(inserts).toEqual([]);
  });

  it("a signed-out person can't assign rooms", async () => {
    signedIn = null;
    expect((await post(agreed(500, 650))).status).toBe(401);
    expect(inserts).toEqual([]);
  });
});
