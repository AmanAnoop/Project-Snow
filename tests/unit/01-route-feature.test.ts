import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeClient(db, "user"),
  createServiceClient: async () => fakeClient(db, "service"),
}));

import { orgRoute, uuid } from "@/lib/api/org-route";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const handler = vi.fn(async () => NextResponse.json({ ok: true }));
const route = orgRoute({ body: z.object({ orgId: uuid }), feature: "party_door" }, handler);
const call = async (orgId = ORG) =>
  route(new Request("https://t.test/api/x", { method: "POST", body: JSON.stringify({ orgId }) }));

/** Sets the platform switch and the chapter's own switch. A second chapter always has its own on. */
function setup({ platform, chapter }: { platform: boolean; chapter: boolean }, status = "active") {
  const member = (id: string, on: boolean) => ({
    org_id: id, user_id: "u1", role: "president", status,
    organizations: { settings: on ? { platform_modules: { party_door: true } } : {} },
  });
  db = createFakeDb();
  db.tables = {
    platform_settings: [{ key: "feature_flags", value: { party_door: platform } }],
    org_members: [member(ORG, chapter), member(OTHER, true)],
  };
}
beforeEach(() => handler.mockClear());

describe("a route for a planned feature", () => {
  it("opens when the platform's and the chapter's switches are both on", async () => {
    setup({ platform: true, chapter: true });
    expect((await call()).status).toBe(200);
  });

  it.each([[true, false], [false, true], [false, false]])("stays closed with platform %s and chapter %s", async (platform, chapter) => {
    setup({ platform, chapter });
    const res = await call();
    expect([res.status, await res.json()]).toEqual([403, { error: "This feature isn't turned on for your chapter." }]);
    expect(handler).not.toHaveBeenCalled();
  });

  it("looks at the chapter in the request, not the person's other chapters", async () => {
    setup({ platform: true, chapter: false });
    expect((await call(OTHER)).status).toBe(200);
    expect((await call(ORG)).status).toBe(403);
  });

  it("stays closed when the switches can't be read", async () => {
    setup({ platform: true, chapter: true });
    db.failOn.add("platform_settings.select");
    // Even where this server's own setting has the feature on.
    vi.stubEnv("PLATFORM_FEATURE_FLAGS", JSON.stringify({ party_door: true }));
    expect((await call()).status).toBe(503);
    expect(handler).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it("is closed on a platform that never saved any switches", async () => {
    setup({ platform: true, chapter: true });
    db.tables.platform_settings = [];
    expect((await call()).status).toBe(403);
  });

  it("refuses a suspended member before looking at switches", async () => {
    setup({ platform: true, chapter: true }, "suspended");
    expect((await call()).status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });
});
