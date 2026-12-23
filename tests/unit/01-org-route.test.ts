import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { z } from "zod";

const ORG = "11111111-1111-4111-8111-111111111111";
const TRIP = "33333333-3333-4333-8333-333333333333";

const state: { user: { id: string } | null; member: Record<string, unknown> | null; memberError: unknown } = { user: null, member: null, memberError: null };
const filters: unknown[][] = [];
const tables: string[] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const chain = { select: () => chain, eq: (column: string, value: unknown) => { filters.push([column, value]); return chain; }, maybeSingle: async () => ({ data: state.member, error: state.memberError }) };
    return { auth: { getUser: async () => ({ data: { user: state.user } }) }, from: (table: string) => { tables.push(table); return chain; }, rpc: async () => ({ data: false, error: null }) };
  },
}));

import { orgRoute, publicRoute, userRoute, uuid } from "@/lib/api/org-route";

const log = vi.spyOn(console, "error");
beforeEach(() => {
  state.user = { id: "u1" };
  state.member = { role: "treasurer", status: "active", organizations: { settings: {} } };
  state.memberError = null;
  log.mockReset().mockImplementation(() => {});
});

const post = (body: unknown, url = "https://t.test/api/x") => new Request(url, { method: "POST", body: JSON.stringify(body) });
const ok = async () => NextResponse.json({ ok: true });

describe("orgRoute", () => {
  it("refuses signed-out, invited and removed people", async () => {
    const route = orgRoute({ body: z.object({ orgId: uuid }) }, ok);
    state.user = null;
    expect((await route(post({ orgId: ORG }))).status).toBe(401);
    state.user = { id: "u1" };
    for (const member of [null, { ...state.member, status: "pending_invite" }, { ...state.member, status: "removed" }]) {
      state.member = member;
      expect((await route(post({ orgId: ORG }))).status).toBe(403);
    }
  });

  it("looks up this person's membership of this organization", async () => {
    filters.length = 0; tables.length = 0;
    await orgRoute({ body: z.object({ orgId: uuid }) }, ok)(post({ orgId: ORG }));
    expect(tables).toEqual(["org_members"]);
    expect(filters).toEqual(expect.arrayContaining([["org_id", ORG], ["user_id", "u1"]]));
  });

  it("refuses a suspended member, whatever their role or the route's own rule", async () => {
    const handler = vi.fn(ok); const authorize = vi.fn(() => true);
    const route = orgRoute({ body: z.object({ orgId: uuid }), authorize }, handler);
    for (const role of ["general_member", "treasurer", "president", "owner"]) {
      state.member = { ...state.member, role, status: "suspended" };
      const res = await route(post({ orgId: ORG }));
      expect([res.status, (await res.json()).error]).toEqual([403, "Your membership is suspended. Ask a chapter officer for help."]);
    }
    expect(authorize).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("still lets in everyone else on the roster", async () => {
    for (const status of ["active", "new_member", "inactive", "alumni"]) {
      state.member = { ...state.member, status };
      expect((await orgRoute({ body: z.object({ orgId: uuid }) }, ok)(post({ orgId: ORG }))).status, status).toBe(200);
    }
  });

  it("refuses a suspended organization", async () => {
    state.member = { ...state.member, organizations: { settings: { platform_suspended: true } } };
    expect((await orgRoute({ body: z.object({ orgId: uuid }) }, ok)(post({ orgId: ORG }))).status).toBe(403);
  });

  it("answers in plain words", async () => {
    const route = orgRoute({ body: z.object({ orgId: uuid, amount: z.number() }) }, ok);
    const res = await route(post({ orgId: ORG, amount: "x" }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.issues[0].path).toBe("amount");
    expect(body.error).toBe("Some of the information is missing or not valid. Check it and try again.");
  });

  it("checks the ids in the address and passes them on", async () => {
    const route = orgRoute({ params: z.object({ tripId: uuid }), body: z.object({ orgId: uuid }) },
      async ({ params }) => NextResponse.json({ trip: params.tripId }));
    const good = await route(post({ orgId: ORG }), { params: Promise.resolve({ tripId: TRIP }) });
    expect(await good.json()).toEqual({ trip: TRIP });
    expect((await route(post({ orgId: ORG }), { params: Promise.resolve({ tripId: "nope" }) })).status).toBe(404);
  });

  it("finds the organization from an id in the address", async () => {
    const seen = vi.fn(async (_id: string) => ORG);
    const route = orgRoute({ params: z.object({ tripId: uuid }), resolveOrgId: ({ params }) => seen(params.tripId) }, ok);
    expect((await route(post({}), { params: Promise.resolve({ tripId: TRIP }) })).status).toBe(200);
    expect(seen).toHaveBeenCalledWith(TRIP);
  });

  it("checks an upload form", async () => {
    const route = orgRoute({ form: z.object({ orgId: uuid, file: z.instanceof(File), tag: z.array(z.string()) }) },
      async ({ form }) => NextResponse.json({ name: form.file.name, tag: form.tag }));
    const data = new FormData();
    data.set("orgId", ORG); data.set("file", new File(["x"], "a.pdf")); data.append("tag", "a"); data.append("tag", "b");
    const res = await route(new Request("https://t.test/api/x", { method: "POST", body: data }));
    expect(await res.json()).toEqual({ name: "a.pdf", tag: ["a", "b"] });
    data.delete("file");
    expect((await route(new Request("https://t.test/api/x", { method: "POST", body: data }))).status).toBe(400);
  });

  it("allows only an exact yes from a custom access check", async () => {
    for (const answer of [false, undefined, null, 1, {}]) {
      const route = orgRoute({ body: z.object({ orgId: uuid }), authorize: async () => answer as never }, ok);
      expect((await route(post({ orgId: ORG }))).status).toBe(403);
    }
    const reason = orgRoute({ body: z.object({ orgId: uuid }), authorize: () => "Only the treasurer can do this." }, ok);
    const res = await reason(post({ orgId: ORG }));
    expect([res.status, (await res.json()).error]).toEqual([403, "Only the treasurer can do this."]);
    const yes = orgRoute({ body: z.object({ orgId: uuid }), authorize: ({ role }) => role === "treasurer" }, ok);
    expect((await yes(post({ orgId: ORG }))).status).toBe(200);
  });

  it("still applies the permission when a custom check says yes", async () => {
    state.member = { ...state.member, role: "general_member" };
    const route = orgRoute({ body: z.object({ orgId: uuid }), permission: "manage_payments", authorize: () => true }, ok);
    expect((await route(post({ orgId: ORG }))).status).toBe(403);
  });

  it("does not blame the person when the membership lookup fails", async () => {
    state.member = null; state.memberError = { code: "57014", message: "canceling statement" };
    expect((await orgRoute({ body: z.object({ orgId: uuid }) }, ok)(post({ orgId: ORG }))).status).toBe(500);
  });

  it("turns a thrown database error into a plain sentence", async () => {
    const route = orgRoute({ body: z.object({ orgId: uuid }) }, async () => { throw { code: "23505", message: 'duplicate key value violates unique constraint "x_key"' }; });
    const res = await route(post({ orgId: ORG }));
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).not.toContain("constraint");
    expect(log).toHaveBeenCalled();
  });
});

describe("userRoute", () => {
  it("needs a signed-in person but no organization", async () => {
    const route = userRoute({ body: z.object({ name: z.string().min(1) }) }, async ({ user, body }) => NextResponse.json({ id: user.id, name: body.name }));
    expect(await (await route(post({ name: "Sam" }))).json()).toEqual({ id: "u1", name: "Sam" });
    expect((await route(post({ name: "" }))).status).toBe(400);
    state.user = null;
    expect((await route(post({ name: "Sam" }))).status).toBe(401);
  });
});

describe("publicRoute", () => {
  it("checks input and slows repeated requests, without sign-in", async () => {
    state.user = null;
    const route = publicRoute({ name: "01-test", limit: { limit: 2, windowMs: 60_000 }, body: z.object({ email: z.string().email() }) }, ok);
    expect((await route(post({ email: "a@b.co" }))).status).toBe(200);
    expect((await route(post({ email: "bad" }))).status).toBe(400);
    expect((await route(post({ email: "a@b.co" }))).status).toBe(429);
  });
});
