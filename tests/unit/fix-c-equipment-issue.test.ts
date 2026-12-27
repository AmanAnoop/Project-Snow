import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  outcomes: [] as Array<string | { code: string; message: string }>,
  calls: [] as Array<Record<string, unknown>>,
  writes: [] as string[],
}));

vi.mock("@/lib/api-org-role", () => ({ requirePermission: async () => null }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    async rpc(_fn: string, args: Record<string, unknown>) {
      state.calls.push(args);
      const next = state.outcomes.shift() ?? "issued";
      return typeof next === "string" ? { data: { outcome: next, assignment_id: "a1" }, error: null } : { data: null, error: next };
    },
    from(table: string) {
      const q: Record<string, unknown> = {};
      q.select = q.eq = () => q;
      q.insert = q.update = () => { state.writes.push(table); return q; };
      q.maybeSingle = q.single = async () => ({ data: table === "sports_equipment" ? { item_name: "Ball" } : { id: "a1" }, error: null });
      return q;
    },
  }),
}));

import { POST } from "@/app/api/equipment/route";

const send = async (body: object) => {
  const res = await POST(new Request("http://t.test/api", { method: "POST", body: JSON.stringify({ orgId: "o1", equipmentId: "e1", ...body }) }));
  return { status: res.status, body: await res.json() };
};
beforeEach(() => { state.outcomes = []; state.calls = []; state.writes = []; });

describe("issuing equipment", () => {
  it("is one database step for this team", async () => {
    expect((await send({ action: "issue", memberId: "m1", jerseyNumber: "7" })).status).toBe(201);
    expect(state.calls).toEqual([{ p_org_id: "o1", p_equipment_id: "e1", p_member_id: "m1", p_jersey_number: "7", p_uniform_size: null }]);
    expect(state.writes).toEqual([]);
  });

  it.each([
    ["none_left", 400, /no units/i],
    ["already_has", 409, /already has/i],
    ["no_item", 404, /team's equipment/i],
    ["not_on_team", 404, /not on this team/i],
  ])("says why when the answer is %s", async (outcome, status, words) => {
    state.outcomes = [outcome];
    const res = await send({ action: "issue", memberId: "m1" });
    expect(res.status).toBe(status);
    expect(res.body.error).toMatch(words);
  });

  it("counts what a bulk issue really gave out", async () => {
    state.outcomes = ["issued", "already_has", "none_left"];
    const res = await send({ action: "issue_bulk", memberIds: ["m1", "m2", "m3", "m4"] });
    expect(res.body).toMatchObject({ issued: 1, skipped: 2, itemName: "Ball" });
    expect(res.body.errors).toHaveLength(1);
    expect(state.calls).toHaveLength(3);
  });
});
