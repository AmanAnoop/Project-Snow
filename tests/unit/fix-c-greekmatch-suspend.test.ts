import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ updates: [] as Array<Record<string, unknown>>, admin: true }));

vi.mock("@/lib/platform-admin", () => ({ isPlatformAdminUser: () => state.admin }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "staff" } } }) } }),
  createServiceClient: async () => ({
    from() {
      const q: Record<string, unknown> = {};
      q.select = q.eq = () => q;
      q.update = (row: Record<string, unknown>) => { state.updates.push(row); return q; };
      q.maybeSingle = async () => ({ data: { id: "p1", user_id: "u2", display_name: "Sample" }, error: null });
      return q;
    },
  }),
}));

import { POST } from "@/app/api/platform-admin/greekmatch-suspend/route";

const act = (suspend: boolean) => POST(new Request("http://t.test/api", { method: "POST", body: JSON.stringify({ userId: "u2", suspend }) }));

beforeEach(() => { state.updates = []; state.admin = true; });

describe("the platform team's suspend and restore", () => {
  it("suspend with the field the person cannot change", async () => {
    expect((await act(true)).status).toBe(200);
    expect(state.updates).toEqual([{ suspended_at: expect.any(String) }]);
  });

  it("restore by clearing it, and showing the profile again", async () => {
    expect((await act(false)).status).toBe(200);
    expect(state.updates).toEqual([{ suspended_at: null, paused: false, is_active: true }]);
  });

  it("are refused to anyone else", async () => {
    state.admin = false;
    expect((await act(true)).status).toBe(403);
    expect(state.updates).toEqual([]);
  });
});
