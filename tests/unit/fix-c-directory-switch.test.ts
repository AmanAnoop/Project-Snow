import { beforeEach, describe, expect, it, vi } from "vitest";

const on = { platform_modules: { interchapter: true } };
const state = vi.hoisted(() => ({ chapters: [] as Array<Record<string, unknown>>, platform: {} as Record<string, boolean>, broken: false }));

vi.mock("@/app/api/interchapter/module-off", async (real) => ({
  ...(await real<typeof import("@/app/api/interchapter/module-off")>()),
  ownChapterOff: async () => null,
}));
vi.mock("@/lib/supabase/server", () => {
  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    q.select = q.in = q.order = q.limit = q.neq = q.eq = () => q;
    q.maybeSingle = async () => (state.broken ? { data: null, error: { message: "no" } } : { data: { value: state.platform }, error: null });
    q.then = (done: (v: unknown) => void) => done({ data: table === "organizations" ? state.chapters : [], error: null });
    return q;
  };
  const client = { from, auth: { getUser: async () => ({ data: { user: { id: "me" } } }) } };
  return { createClient: async () => client, createServiceClient: async () => client };
});

import { GET as directory } from "@/app/api/interchapter/directory/route";
import { GET as orgs } from "@/app/api/interchapter/orgs/route";

const chapter = (name: string, settings: unknown) => ({ id: name, name, type: "fraternity", campus: "Example", settings });
const req = () => new Request("http://t.test/api?exclude_org_id=me");
const listed = async () => ({
  directory: (await (await directory(req())).json()).totalChapters as number,
  search: ((await (await orgs(req())).json()) as Array<Record<string, unknown>>),
});

beforeEach(() => Object.assign(state, {
  platform: {}, broken: false,
  chapters: [chapter("On", { ...on, greek_affiliation_id: "sigma-chi" }), chapter("Never chosen", { greek_affiliation_id: "sigma-chi" }),
    chapter("Off", { platform_modules: { interchapter: false }, greek_affiliation_id: "sigma-chi" })],
}));

describe("chapters others can find", () => {
  it("are only those with shared events on, and nothing about their settings is sent", async () => {
    const { search } = await listed();
    expect(search).toEqual([{ id: "On", name: "On", type: "fraternity", campus: "Example" }]);
  });

  it("are none when the platform switch is off", async () => {
    state.platform = { interchapter: false };
    expect(await listed()).toEqual({ directory: 0, search: [] });
  });

  it("are not listed when the switch can't be read", async () => {
    state.broken = true;
    expect((await directory(req())).status).toBe(503);
    expect((await orgs(req())).status).toBe(503);
  });
});
