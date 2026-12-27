import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: "u1" } as { id: string } | null,
  held: false,
  broken: "",
  files: ["a.jpg", "b.jpg"],
  removed: [] as string[],
  moved: [] as string[][],
  left: [] as unknown[],
  written: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/active-org-membership-server", () => ({
  loadActiveMembershipServer: async () => ({ orgId: "o1", orgType: "fraternity" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from() {
      const q: Record<string, unknown> = {};
      q.upsert = q.update = (row: Record<string, unknown>) => { state.written.push(row); return q; };
      q.select = q.eq = () => q;
      q.single = async () => ({ data: {}, error: null });
      return q;
    },
  }),
  createServiceClient: async () => ({
    rpc: async (name: string, args: unknown) => {
      state.left.push([name, args]);
      return state.broken === "leave" ? { data: null, error: { message: "no" } } : { data: state.held, error: null };
    },
    from: () => ({ delete: () => ({ in: async () => ({ error: null }) }) }),
    storage: { from: () => ({
      list: async () => ({ data: state.files.map((name) => ({ name })), error: null }),
      move: async (from: string, to: string) => (state.broken === "files" ? { error: { message: "no" } } : (state.moved.push([from, to]), { error: null })),
      remove: async (paths: string[]) => (state.broken === "files" ? { error: { message: "no" } } : (state.removed.push(...paths), { error: null })),
    }) },
  }),
}));

import { DELETE, PATCH, POST } from "@/app/api/greekmatch/profiles/route";

const json = (method: string, body: object) => new Request("http://t.test/api", { method, body: JSON.stringify(body) });

beforeEach(() => Object.assign(state, { user: { id: "u1" }, held: false, broken: "", removed: [], moved: [], left: [], written: [] }));

describe("deleting a GreekMatch profile", () => {
  it("removes the files, for the signed-in person only", async () => {
    const res = await DELETE();
    expect([res.status, await res.json()]).toEqual([200, { deleted: true }]);
    expect(state.left).toEqual([["greekmatch_leave", { p_user: "u1" }]]);
    expect(state.removed).toEqual(["greekmatch/u1/a.jpg", "greekmatch/u1/b.jpg"]);
  });

  it("answers the same while a report is open, and moves them where no link or profile reaches", async () => {
    state.held = true;
    const res = await DELETE();
    expect([res.status, await res.json()]).toEqual([200, { deleted: true }]);
    expect(state.removed).toEqual([]);
    expect(state.moved).toEqual([
      ["greekmatch/u1/a.jpg", "greekmatch-held/u1/a.jpg"],
      ["greekmatch/u1/b.jpg", "greekmatch-held/u1/b.jpg"],
    ]);
  });

  it("says it did not finish when a kept file can't be moved", async () => {
    state.held = true;
    state.broken = "files";
    expect((await DELETE()).status).toBe(502);
  });

  it.each(["leave", "files"])("says it did not finish when %s fails", async (broken) => {
    state.broken = broken;
    expect((await DELETE()).status).toBe(502);
  });

  it("is refused when signed out", async () => {
    state.user = null;
    expect((await DELETE()).status).toBe(401);
    expect(state.left).toEqual([]);
  });
});

describe("saving does not undo a pause", () => {
  it("leaves pause and visibility alone when the profile is saved", async () => {
    await POST(json("POST", { displayName: "Sample" }));
    expect(Object.keys(state.written[0])).not.toContain("paused");
    expect(Object.keys(state.written[0])).not.toContain("is_active");
  });

  it("can pause through an update but never resume", async () => {
    await PATCH(json("PATCH", { paused: false, isActive: true, bio: "x" }));
    expect(state.written[0]).toEqual({ bio: "x" });
    await PATCH(json("PATCH", { paused: true }));
    expect(state.written[1]).toEqual({ paused: true });
  });
});
