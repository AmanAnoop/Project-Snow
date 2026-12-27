import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  proposal: { proposing_org_id: "a", target_org_id: "b", status: "accepted", event_name: "Mixer" } as Record<string, string> | null,
  inserted: [] as Array<Record<string, unknown>>,
  broken: false,
}));

vi.mock("@/app/api/interchapter/module-off", () => ({
  moduleOff: async () => null,
  cantCheck: () => new Response(null, { status: 503 }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    rpc: async () => ({ data: true, error: null }),
    from(table: string) {
      let inserted = false;
      const q: Record<string, unknown> = {};
      q.select = q.eq = () => q;
      q.insert = (row: Record<string, unknown>) => { inserted = true; state.inserted.push(row); return q; };
      q.maybeSingle = q.single = async () => {
        if (table === "interchapter_proposals") return state.broken ? { data: null, error: { message: "secret detail" } } : { data: state.proposal, error: null };
        return { data: inserted ? { id: "w1" } : null, error: null };
      };
      return q;
    },
  }),
}));

import { POST } from "@/app/api/interchapter/workspaces/route";

const start = (body: object) => POST(new Request("http://t.test/api", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => Object.assign(state, { proposal: { proposing_org_id: "a", target_org_id: "b", status: "accepted", event_name: "Mixer" }, inserted: [], broken: false }));

describe("starting a shared workspace", () => {
  it("takes its two chapters from the proposal, whatever the browser sends", async () => {
    expect((await start({ proposalId: "p1", orgIds: ["a", "c", "d"], title: "" })).status).toBe(200);
    expect(state.inserted[0]).toMatchObject({ org_ids: ["a", "b"], title: "Mixer", proposal_id: "p1" });
  });

  it.each(["pending", "declined", "cancelled", "counter_proposed"])("is refused in plain words while the proposal is %s", async (status) => {
    state.proposal!.status = status;
    const res = await start({ proposalId: "p1" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/accepted/i);
    expect(state.inserted).toEqual([]);
  });

  it("is refused for a proposal that isn't there", async () => {
    state.proposal = null;
    expect((await start({ proposalId: "p1" })).status).toBe(404);
  });

  it("stops without the database's words when the proposal can't be read", async () => {
    state.broken = true;
    const res = await start({ proposalId: "p1" });
    expect(res.status).toBe(503);
    expect(state.inserted).toEqual([]);
  });
});
