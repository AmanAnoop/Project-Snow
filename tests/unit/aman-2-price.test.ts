import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseSuggestedPrice, suggestedPriceText } from "@/lib/event-price";

let inserted: Record<string, unknown> | null = null;
let updated: Record<string, unknown> | null = null;
let allowed = true;
let actor: { id: string; chapter: string; canManageEvents: boolean } | null;
let permissionUnavailable: boolean;
const permission = vi.fn(async (name: string, args: { p_org_id: string; p_permission: string }) => ({
  data: Boolean(allowed && actor?.canManageEvents && actor.chapter === args.p_org_id && name === "has_permission" && args.p_permission === "manage_events"),
  error: permissionUnavailable ? { code: "503" } : null,
}));

vi.mock("@/lib/event-hub", () => ({ applyEventBlueprint: async () => null }));
vi.mock("@/lib/org-time-zone", () => ({ loadOrgTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: actor } }) },
    rpc: permission,
    from: () => {
      const query = {
        insert(row: Record<string, unknown>) { if ("title" in row) inserted = row; return query; },
        update(row: Record<string, unknown>) { updated = row; return query; },
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: {}, error: null }),
        single: async () => ({ data: { id: "e1", status: "draft", ...(updated ?? inserted) }, error: null }),
      };
      return query;
    },
  }),
}));

import { POST } from "@/app/api/events/route";
import { PATCH } from "@/app/api/events/[id]/route";

const create = (body: object) =>
  POST(new Request("http://localhost/api/events", { method: "POST", body: JSON.stringify({ orgId: "o1", title: "Mixer", startsAt: "2027-01-08T02:00:00Z", ...body }) }));
const edit = (body: object) =>
  PATCH(new Request("http://localhost/api/events/e1", { method: "PATCH", body: JSON.stringify({ orgId: "o1", ...body }) }), { params: Promise.resolve({ id: "e1" }) });

beforeEach(() => {
  inserted = null;
  updated = null;
  allowed = true;
  actor = { id: "social-chair", chapter: "o1", canManageEvents: true };
  permissionUnavailable = false;
  permission.mockClear();
});

describe("reading a typed price", () => {
  it("treats blank as no price and 0 as free", () => {
    for (const blank of [null, undefined, "", "  "]) expect(parseSuggestedPrice(blank)).toEqual({ ok: true, value: null });
    expect(parseSuggestedPrice("0")).toEqual({ ok: true, value: 0 });
  });
  it("keeps cents", () => {
    expect(parseSuggestedPrice("24.5")).toEqual({ ok: true, value: 24.5 });
    expect(parseSuggestedPrice(" .50 ")).toEqual({ ok: true, value: 0.5 });
    expect(parseSuggestedPrice("1.005")).toEqual({ ok: true, value: 1.01 });
    expect(parseSuggestedPrice(1.005)).toEqual({ ok: true, value: 1.01 });
    expect(parseSuggestedPrice(19.999)).toEqual({ ok: true, value: 20 });
    expect(parseSuggestedPrice(1e-12)).toEqual({ ok: true, value: 0 });
    expect(parseSuggestedPrice("99999.995")).toEqual({ ok: true, value: 100_000 });
    expect(parseSuggestedPrice("100000.000")).toEqual({ ok: true, value: 100_000 });
  });
  it("refuses inputs that are not a nonnegative decimal within the limit", () => {
    for (const bad of ["abc", "-1", -5, "Infinity", Infinity, NaN, 100_001, "100000.00000000001", "0x25", "1e2", "2,500", "1.2.3", [], [25], {}, true]) {
      expect(parseSuggestedPrice(bad).ok).toBe(false);
    }
  });
});

it("shows the price in plain words", () => {
  expect([0, 25, 24.5, 1200].map(suggestedPriceText)).toEqual(["Free", "$25 per person", "$24.50 per person", "$1,200 per person"]);
});

describe("saving the suggested price", () => {
  it("is saved with a new event", async () => {
    expect((await create({ suggestedPrice: "24.50" })).status).toBe(201);
    expect(permission).toHaveBeenCalledWith("has_permission", { p_org_id: "o1", p_permission: "manage_events" });
    expect(inserted).toMatchObject({ suggested_price: 24.5 });
  });
  it.each([
    { id: "plain member", chapter: "o1", canManageEvents: false },
    { id: "suspended social chair", chapter: "o1", canManageEvents: false },
    { id: "owner of another chapter", chapter: "o2", canManageEvents: true },
  ])("refuses creation by a $id", async (caller) => {
    actor = caller;
    expect((await create({ suggestedPrice: "24.50", repeatWeeks: 3 })).status).toBe(403);
    expect(inserted).toBeNull();
  });
  it("refuses creation when permission cannot be checked", async () => {
    permissionUnavailable = true;
    expect((await create({})).status).toBe(503);
    expect(inserted).toBeNull();
  });
  it("refuses creation for a signed-out caller", async () => {
    actor = null;
    expect((await create({})).status).toBe(401);
    expect(inserted).toBeNull();
  });
  it("is left out when blank", async () => {
    expect((await create({ suggestedPrice: null })).status).toBe(201);
    expect(inserted).not.toHaveProperty("suggested_price");
  });
  it("refuses a bad price before saving anything", async () => {
    expect((await create({ suggestedPrice: "-3" })).status).toBe(400);
    expect((await create({ suggestedPrice: [25] })).status).toBe(400);
    expect(inserted).toBeNull();
  });
  it("can be changed and removed, and other edits leave it alone", async () => {
    await edit({ suggestedPrice: "30" });
    expect(updated).toMatchObject({ suggested_price: 30 });
    await edit({ suggestedPrice: null });
    expect(updated).toMatchObject({ suggested_price: null });
    await edit({ title: "New name" });
    expect(updated).not.toHaveProperty("suggested_price");
  });
  it("cannot be changed without permission to manage events", async () => {
    allowed = false;
    expect((await edit({ suggestedPrice: "1" })).status).toBe(403);
    expect(updated).toBeNull();
  });
});
