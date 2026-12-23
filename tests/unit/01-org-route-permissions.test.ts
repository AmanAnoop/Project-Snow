import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { z } from "zod";

const mock = vi.hoisted(() => ({ rpc: vi.fn(), member: null as Record<string, unknown> | null }));
vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: vi.fn(),
  createClient: async () => {
    const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: mock.member, error: null }) };
    return { auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) }, from: () => chain, rpc: mock.rpc };
  },
}));

import { PATCH as editRiskItem } from "@/app/api/risk/items/route";
import { orgRoute, uuid } from "@/lib/api/org-route";

const ORG = "11111111-1111-4111-8111-111111111111";
const ITEM = "22222222-2222-4222-8222-222222222222";
const body = z.object({ orgId: uuid });
const handler = vi.fn(async () => NextResponse.json({ ok: true }));
const post = (fields: object = {}) =>
  new Request("https://t.test/api/x", { method: "POST", body: JSON.stringify({ orgId: ORG, ...fields }) });
const as = (role: string, status = "active", settings: object = {}) => {
  mock.member = { role, status, organizations: { settings } };
};

/** What the database answers: role grants and current seats together. */
const databaseSays = (allowed: boolean) => mock.rpc.mockResolvedValue({ data: allowed, error: null });

beforeEach(() => {
  handler.mockClear();
  mock.rpc.mockReset();
  databaseSays(true);
  as("general_member");
});

describe("orgRoute permission", () => {
  it("lets in a member whose seat grants what their role does not", async () => {
    const res = await orgRoute({ body, permission: "manage_housing" }, handler)(post());
    expect(res.status).toBe(200);
    expect(mock.rpc.mock.calls).toEqual([["has_permission", { p_org_id: ORG, p_permission: "manage_housing" }]]);
  });

  it("refuses when the database says no, even if the app's role map says yes", async () => {
    as("president");
    databaseSays(false);
    const res = await orgRoute({ body, permission: "manage_housing" }, handler)(post());
    expect([res.status, await res.json()]).toEqual([403, { error: "You don't have permission to do this." }]);
    expect(handler).not.toHaveBeenCalled();
  });

  it("refuses with a try-again answer when access can't be checked", async () => {
    as("president");
    mock.rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "canceling statement" } });
    const res = await orgRoute({ body, permission: "manage_housing" }, handler)(post());
    expect([res.status, await res.json()]).toEqual([503, { error: "Couldn't check your access. Try again." }]);
    expect(handler).not.toHaveBeenCalled();
  });

  it("checks membership before asking about permissions", async () => {
    const route = orgRoute({ body, permission: "manage_housing" }, handler);
    for (const status of ["removed", "pending_invite", "suspended"]) {
      as("president", status);
      expect((await route(post())).status, status).toBe(403);
    }
    mock.member = null;
    expect((await route(post())).status).toBe(403);
    expect(mock.rpc).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("does not let a seat stand in for a required role", async () => {
    const route = orgRoute({ body, permission: "manage_housing", roles: ["treasurer"] }, handler);
    expect((await route(post())).status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
    as("treasurer");
    expect((await route(post())).status).toBe(200);
  });

  it("keeps the route's own narrower rule on top of a seat", async () => {
    const route = orgRoute({ body, permission: "manage_housing", authorize: () => "Not your record." }, handler);
    const res = await route(post());
    expect([res.status, await res.json()]).toEqual([403, { error: "Not your record." }]);
    expect(handler).not.toHaveBeenCalled();
  });

  it("does not let a seat into a suspended organization", async () => {
    as("general_member", "active", { platform_suspended: true });
    expect((await orgRoute({ body, permission: "manage_housing" }, handler)(post())).status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it("does not ask about permissions on a route that names none", async () => {
    expect((await orgRoute({ body, roles: ["general_member"] }, handler)(post())).status).toBe(200);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});

describe("a real route that uses it", () => {
  it("gets a seat holder past the access check on risk items", async () => {
    // No change was sent, so an allowed caller is told that instead of being refused.
    expect((await editRiskItem(post({ id: ITEM }))).status).toBe(400);
    databaseSays(false);
    expect((await editRiskItem(post({ id: ITEM }))).status).toBe(403);
  });
});
