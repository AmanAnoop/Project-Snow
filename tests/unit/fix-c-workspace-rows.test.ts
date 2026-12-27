import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ entries: [] as Row[], workspaceWrites: 0, refuse: false }));

vi.mock("@/app/api/interchapter/module-off", () => ({
  moduleOff: async () => null,
  cantCheck: () => new Response(null, { status: 503 }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    rpc: async () => ({ data: true, error: null }),
    from(table: string) {
      const where: Row = {};
      let write: null | { op: string; row: Row } = null;
      const refused = () => ({ data: null, error: state.refuse ? { code: "42501", message: "rls" } : null });
      const run = () => {
        if (!write) return { data: state.entries.filter((r) => Object.entries(where).every(([k, v]) => r[k] === v)), error: null };
        if (state.refuse) return refused();
        if (table !== "interchapter_workspace_entries") return { data: null, error: null };
        if (write.op === "update") {
          const hit = state.entries.filter((r) => Object.entries(where).every(([k, v]) => r[k] === v));
          hit.forEach((r) => Object.assign(r, write!.row));
          return { data: hit, error: null };
        }
        const same = write.row.key && state.entries.some((r) => r.kind === write!.row.kind && r.key === write!.row.key);
        if (!same) state.entries.push({ id: `e${state.entries.length + 1}`, done: false, created_at: "2026-12-27T00:00:00Z", ...write.row });
        return { data: null, error: null };
      };
      const q: Row = {};
      q.select = q.order = q.limit = () => q;
      q.eq = (k: string, v: unknown) => { where[k] = v; return q; };
      q.insert = q.upsert = (row: Row) => { write = { op: "insert", row }; return q; };
      q.update = (row: Row) => { write = { op: "update", row }; if (table === "interchapter_workspaces") state.workspaceWrites += 1; return q; };
      q.single = q.maybeSingle = async () => ({ data: { id: "w1", title: "Mixer", org_ids: ["a", "b"], shared_budget: { total: 9, line_items: ["old"] } }, error: null });
      q.then = (done: (v: unknown) => void) => done(run());
      return q;
    },
  }),
}));

import { GET, PATCH } from "@/app/api/interchapter/workspaces/route";

const patch = (body: object) => PATCH(new Request("http://t.test/api", { method: "PATCH", body: JSON.stringify({ id: "w1", senderName: "Sam", ...body }) }));
const read = async () => (await (await GET(new Request("http://t.test/api?id=w1"))).json()).workspace;

beforeEach(() => Object.assign(state, { entries: [], workspaceWrites: 0, refuse: false }));

describe("a shared workspace with two people editing", () => {
  it("keeps everything both add, each as its own row", async () => {
    await Promise.all([
      patch({ task: { title: "Venue" } }), patch({ task: { title: "Buses" } }),
      patch({ guest: { name: "Alex", org: "A" } }), patch({ guest: { name: "Bo", org: "B" } }),
      patch({ chatMessage: "one" }), patch({ chatMessage: "two" }),
      patch({ budgetLine: { label: "Deposit", amount: 5, org: "A" } }),
      patch({ sharedDocument: { title: "Permit", url: "https://x.test/p" } }),
    ]);
    const ws = await read();
    expect(ws.shared_tasks.map((t: Row) => t.title)).toEqual(["Venue", "Buses"]);
    expect(ws.guest_list.map((g: Row) => g.name)).toEqual(["Alex", "Bo"]);
    expect(ws.chat_messages.map((m: Row) => m.body)).toEqual(["one", "two"]);
    expect(ws.shared_budget).toEqual({ total: 9, line_items: [{ label: "Deposit", amount: 5, org: "A" }] });
    expect(ws.shared_documents[0]).toMatchObject({ title: "Permit", uploaded_by: "Sam" });
    expect(state.workspaceWrites).toBe(0);
  });

  it("ticks one task or checklist item without touching the others", async () => {
    await patch({ task: { title: "Venue" } });
    await patch({ task: { title: "Buses" } });
    await patch({ taskToggle: { id: "e1", done: true } });
    await patch({ riskItem: { security: true } });
    await patch({ riskItem: { transportation: true } });
    await patch({ riskItem: { security: false } });
    const ws = await read();
    expect(ws.shared_tasks.map((t: Row) => t.done)).toEqual([true, false]);
    expect(ws.risk_checklist).toEqual({ security: false, transportation: true });
  });

  it("says so when something was not saved", async () => {
    state.refuse = true;
    const res = await patch({ task: { title: "Venue" } });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
