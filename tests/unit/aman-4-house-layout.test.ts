import { beforeEach, describe, expect, it, vi } from "vitest";
import { can, type Permission, type RoleName } from "@/lib/permissions";
import {
  TEMPLATE_SHAPES,
  firstOpenSpot,
  placementProblem,
  shapeProblem,
  smallestShapeFor,
  type HouseShape,
} from "@/lib/board/house-layout";

type Row = Record<string, unknown>;
const ORG = "11111111-1111-4111-8111-111111111111";
const ROOM_A = "22222222-2222-4222-8222-222222222222";
const ROOM_B = "33333333-3333-4333-8333-333333333333";

let tables: Record<string, Row[]>;
let signedIn: string | null;
let switchOn: boolean;
let rpcCalls: Row[];
let rpcResult: { data: unknown; error: { code: string; message: string } | null };
let writes: Array<{ table: string; op: string; values: Row }>;

/** has_permission() as the database answers it for this person: their role, and only while active. */
const hasPermission = (args: Row) => {
  const me = (tables.org_members ?? []).find((m) => m.org_id === args.p_org_id && m.user_id === signedIn && !["removed", "pending_invite", "suspended"].includes(String(m.status)));
  return { data: Boolean(me) && can(String(me!.role) as RoleName, args.p_permission as Permission), error: null };
};

function fakeSupabase() {
  return {
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: signedIn } : null } }) },
    rpc: async (fn: string, args: Row) => { if (fn === "has_permission") return hasPermission(args); rpcCalls.push({ fn, ...args }); return rpcResult; },
    from(table: string) {
      const tests: Array<(r: Row) => boolean> = [];
      let op = "select";
      let values: Row = {};
      const run = () => {
        if (op !== "select") writes.push({ table, op, values });
        if (op === "insert") { (tables[table] ??= []).push(values); return { data: [values], error: null }; }
        const rows = (tables[table] ?? []).filter((r) => tests.every((t) => t(r)));
        if (op === "update") rows.forEach((r) => Object.assign(r, values, { revision: Number(r.revision) + 1 }));
        return { data: rows, error: null };
      };
      const q = {
        select: () => q,
        insert: (v: Row) => { op = "insert"; values = v; return q; },
        update: (v: Row) => { op = "update"; values = v; return q; },
        eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return q; },
        maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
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
vi.mock("@/lib/board/access", () => ({ houseBuilderEnabled: async () => switchOn }));

import { GET, POST, PUT } from "@/app/api/housing/layout/route";

const two: HouseShape = TEMPLATE_SHAPES.two_story;

describe("house shapes and placing rooms", () => {
  it("each starting shape is a valid house", () => {
    for (const shape of Object.values(TEMPLATE_SHAPES)) expect(shapeProblem(shape)).toBeNull();
  });

  it("refuses houses that are too big or too small", () => {
    expect(shapeProblem({ floors: 0, cols: 12, rows: 8 })).toBe("A house has 1 to 8 floors.");
    expect(shapeProblem({ floors: 9, cols: 12, rows: 8 })).toBe("A house has 1 to 8 floors.");
    expect(shapeProblem({ floors: 1, cols: 3, rows: 8 })).toMatch(/4 to 40 squares/);
    expect(shapeProblem({ floors: 1, cols: 12, rows: 41 })).toMatch(/4 to 40 squares/);
  });

  it("a room must fit the floor and not overlap; touching is fine", () => {
    const a = { floor: 1, x: 0, y: 0, w: 3, h: 2 };
    expect(placementProblem(two, a, [])).toBeNull();
    expect(placementProblem(two, { floor: 1, x: 3, y: 0, w: 3, h: 2 }, [a])).toBeNull();
    expect(placementProblem(two, { floor: 1, x: 2, y: 1, w: 3, h: 2 }, [a])).toBe("That spot overlaps another room.");
    expect(placementProblem(two, { floor: 2, x: 0, y: 0, w: 3, h: 2 }, [a])).toBeNull();
    expect(placementProblem(two, { floor: 1, x: 10, y: 0, w: 3, h: 2 }, [])).toBe("That room would be outside the house.");
    expect(placementProblem(two, { floor: 3, x: 0, y: 0, w: 3, h: 2 }, [])).toBe("That room would be outside the house.");
    expect(placementProblem(two, { floor: 1, x: -1, y: 0, w: 3, h: 2 }, [])).toBe("That room would be outside the house.");
    expect(placementProblem(two, { floor: 1, x: 0.5, y: 0, w: 3, h: 2 }, [])).toBe("That room would be outside the house.");
  });

  it("finds the first open spot, row by row, and says when a floor is full", () => {
    const placed = [{ floor: 1, x: 0, y: 0, w: 3, h: 2 }];
    expect(firstOpenSpot(two, 1, 3, 2, placed)).toEqual({ floor: 1, x: 3, y: 0, w: 3, h: 2 });
    expect(firstOpenSpot({ ...two, cols: 4, rows: 4 }, 1, 4, 4, placed)).toBeNull();
  });

  it("knows the smallest house that still holds the rooms", () => {
    expect(smallestShapeFor([{ floor: 2, x: 8, y: 3, w: 3, h: 2 }])).toEqual({ floors: 2, cols: 11, rows: 5 });
    expect(smallestShapeFor([])).toEqual({ floors: 1, cols: 4, rows: 4 });
  });
});

describe("the house builder's route", () => {
  const officer = "u-officer";
  const req = (method: string, body?: Row, query = "") =>
    new Request(`https://t.test/api/housing/layout${query}`, { method, body: body ? JSON.stringify({ orgId: ORG, ...body }) : undefined });
  const ctx = { params: Promise.resolve({}) } as never;
  const asRole = (role: string, status = "active", org = ORG) => {
    tables.org_members = [{ org_id: org, user_id: officer, role, status, organizations: { settings: {} } }];
  };

  beforeEach(() => {
    signedIn = officer;
    switchOn = true;
    rpcCalls = [];
    writes = [];
    rpcResult = { data: { status: "saved", revision: 1 }, error: null };
    tables = {
      organizations: [{ id: ORG, settings: {} }],
      housing_layouts: [],
      housing_room_spots: [],
    };
    asRole("vice_president");
  });

  it("answers 404 with the switch off, for reading and for changes", async () => {
    switchOn = false;
    expect((await GET(req("GET", undefined, `?org_id=${ORG}`), ctx)).status).toBe(404);
    expect((await PUT(req("PUT", { template: "blank", floors: 1, cols: 12, rows: 8 }), ctx)).status).toBe(404);
    expect((await POST(req("POST", { roomId: ROOM_A, expectedRevision: 0, box: null }), ctx)).status).toBe(404);
    expect(writes).toEqual([]);
    expect(rpcCalls).toEqual([]);
  });

  it("a member reads the house but may not change it", async () => {
    tables.housing_layouts = [{ org_id: ORG, template: "two_story", floors: 2, cols: 12, rows: 6, revision: 3 }];
    tables.housing_room_spots = [{ org_id: ORG, room_id: ROOM_A, floor: 1, x: 0, y: 0, w: 3, h: 2 }];
    asRole("general_member");
    const res = await GET(req("GET", undefined, `?org_id=${ORG}`), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      canEdit: false,
      layout: { floors: 2, revision: 3 },
      spots: [{ roomId: ROOM_A, floor: 1, x: 0, y: 0, w: 3, h: 2 }],
    });
    expect((await PUT(req("PUT", { template: "blank", floors: 1, cols: 12, rows: 8, expectedRevision: 3 }), ctx)).status).toBe(403);
    expect((await POST(req("POST", { roomId: ROOM_A, expectedRevision: 3, box: null }), ctx)).status).toBe(403);
    expect(writes).toEqual([]);
    expect(rpcCalls).toEqual([]);
  });

  it.each([
    ["a suspended officer", "vice_president", "suspended", ORG, 403],
    ["an officer from another chapter", "owner", "active", "99999999-9999-4999-8999-999999999999", 403],
  ] as const)("%s can't read or change it", async (_who, role, status, org, code) => {
    asRole(role, status, org);
    expect((await GET(req("GET", undefined, `?org_id=${ORG}`), ctx)).status).toBe(code);
    expect((await POST(req("POST", { roomId: ROOM_A, expectedRevision: 0, box: null }), ctx)).status).toBe(code);
    expect(rpcCalls).toEqual([]);
  });

  it("a signed-out person can't read or change it", async () => {
    signedIn = null;
    expect((await GET(req("GET", undefined, `?org_id=${ORG}`), ctx)).status).toBe(401);
    expect((await PUT(req("PUT", { template: "blank", floors: 1, cols: 12, rows: 8 }), ctx)).status).toBe(401);
  });

  it("a housing officer draws the house, then changes it only at the revision they saw", async () => {
    const drawn = await PUT(req("PUT", { template: "two_story", floors: 2, cols: 12, rows: 6 }), ctx);
    expect(drawn.status).toBe(200);
    expect(writes[0]).toMatchObject({ table: "housing_layouts", op: "insert", values: { org_id: ORG, template: "two_story", floors: 2 } });
    tables.housing_layouts[0].revision = 0;
    const stale = await PUT(req("PUT", { template: "two_story", floors: 3, cols: 12, rows: 6, expectedRevision: 5 }), ctx);
    expect(stale.status).toBe(409);
    expect((await stale.json()).status).toBe("conflict");
    const ok = await PUT(req("PUT", { template: "two_story", floors: 3, cols: 12, rows: 6, expectedRevision: 0 }), ctx);
    expect(ok.status).toBe(200);
    expect(tables.housing_layouts[0]).toMatchObject({ floors: 3, revision: 1 });
  });

  it("refuses a shape out of range before writing", async () => {
    const res = await PUT(req("PUT", { template: "blank", floors: 9, cols: 12, rows: 8 }), ctx);
    expect(res.status).toBe(400);
    expect(writes).toEqual([]);
  });

  it("places a room through the database's checked function", async () => {
    tables.housing_layouts = [{ org_id: ORG, template: "two_story", floors: 2, cols: 12, rows: 6, revision: 0 }];
    const res = await POST(req("POST", { roomId: ROOM_A, expectedRevision: 0, box: { floor: 1, x: 0, y: 0, w: 3, h: 2 } }), ctx);
    expect(res.status).toBe(200);
    expect(rpcCalls).toEqual([{
      fn: "place_housing_room", p_org_id: ORG, p_room_id: ROOM_A, p_expected_revision: 0,
      p_floor: 1, p_x: 0, p_y: 0, p_w: 3, p_h: 2,
    }]);
  });

  it("says why a spot is taken, without calling the database", async () => {
    tables.housing_layouts = [{ org_id: ORG, template: "two_story", floors: 2, cols: 12, rows: 6, revision: 1 }];
    tables.housing_room_spots = [{ org_id: ORG, room_id: ROOM_A, floor: 1, x: 0, y: 0, w: 3, h: 2 }];
    const res = await POST(req("POST", { roomId: ROOM_B, expectedRevision: 1, box: { floor: 1, x: 1, y: 1, w: 3, h: 2 } }), ctx);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ status: "failed", error: "That spot overlaps another room." });
    expect(rpcCalls).toEqual([]);
  });

  it("passes on the database's refusal and a stale revision", async () => {
    tables.housing_layouts = [{ org_id: ORG, template: "two_story", floors: 2, cols: 12, rows: 6, revision: 1 }];
    rpcResult = { data: null, error: { code: "23P01", message: "That spot overlaps another room." } };
    expect((await POST(req("POST", { roomId: ROOM_B, expectedRevision: 1, box: { floor: 1, x: 6, y: 0, w: 3, h: 2 } }), ctx)).status).toBe(409);
    rpcResult = { data: { status: "conflict", revision: 4 }, error: null };
    const stale = await POST(req("POST", { roomId: ROOM_B, expectedRevision: 1, box: { floor: 1, x: 6, y: 0, w: 3, h: 2 } }), ctx);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ status: "conflict", layout: { revision: 1 } });
  });

  it("an editor with an old picture gets the current house back, even where their spot is now taken", async () => {
    tables.housing_layouts = [{ org_id: ORG, template: "two_story", floors: 2, cols: 12, rows: 6, revision: 2 }];
    tables.housing_room_spots = [{ org_id: ORG, room_id: ROOM_A, floor: 1, x: 0, y: 0, w: 3, h: 2 }];
    const res = await POST(req("POST", { roomId: ROOM_B, expectedRevision: 1, box: { floor: 1, x: 0, y: 0, w: 3, h: 2 } }), ctx);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ status: "conflict", layout: { revision: 2 }, spots: [{ roomId: ROOM_A }] });
    expect(rpcCalls).toEqual([]);
  });

  it("asks for the house to be drawn before a room is placed", async () => {
    const res = await POST(req("POST", { roomId: ROOM_A, expectedRevision: 0, box: { floor: 1, x: 0, y: 0, w: 3, h: 2 } }), ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Draw the house first.");
  });
});
