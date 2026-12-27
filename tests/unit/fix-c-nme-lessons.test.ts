import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ role: "president", updates: [] as Record<string, unknown>[], rpcs: [] as unknown[] }));

vi.mock("@/lib/api-org-role", () => ({
  getMemberRole: async () => state.role,
  requireAnyPermission: async () => (state.role === "general_member" ? new Response("{}", { status: 403 }) : null),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async (name: string, args: unknown) => (state.rpcs.push([name, args]), { error: null }),
    from: () => {
      const q: Record<string, unknown> = {};
      q.update = (row: Record<string, unknown>) => (state.updates.push(row), q);
      q.select = q.eq = () => q;
      q.single = async () => ({ data: { id: "m1" }, error: null });
      return q;
    },
  }),
}));
import { PATCH } from "@/app/api/nme/modules/route";

const patch = (body: Record<string, unknown>) => PATCH(new Request("http://t.test/api", { method: "PATCH", body: JSON.stringify(body) }));
beforeEach(() => Object.assign(state, { role: "president", updates: [], rpcs: [] }));

describe("lessons", () => {
  it("can be hidden and shown", async () => {
    await patch({ orgId: "o1", id: "m1", isHidden: true });
    await patch({ orgId: "o1", id: "m1", isHidden: false });
    expect(state.updates).toEqual([{ is_hidden: true }, { is_hidden: false }]);
  });

  it("are reordered all at once", async () => {
    expect((await patch({ orgId: "o1", order: ["b", "a"] })).status).toBe(200);
    expect(state.rpcs).toEqual([["nme_reorder", { p_org_id: "o1", p_ids: ["b", "a"] }]]);
    expect(state.updates).toEqual([]);
  });

  it("are not reordered by a plain member", async () => {
    state.role = "general_member";
    expect((await patch({ orgId: "o1", order: ["b", "a"] })).status).toBe(403);
    expect(state.rpcs).toEqual([]);
  });
});
