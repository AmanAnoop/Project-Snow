import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  inserts: [] as Array<Record<string, unknown>>,
  filters: [] as unknown[],
  officerOf: ["b"] as string[],
  refuse: false,
  sent: [] as unknown[],
  rows: [{ id: "2" }, { id: "1" }],
}));

vi.mock("@/app/api/interchapter/module-off", () => ({
  moduleOff: async () => null,
  ownChapterOff: async () => null,
  cantCheck: () => new Response(null, { status: 503 }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    rpc: async (name: string, args: { p_org_id: string }) => {
      if (name === "send_workspace_message") {
        state.sent.push(args);
        return { data: null, error: state.refuse ? { code: "42501", message: "rls" } : null };
      }
      return { data: state.officerOf.includes(args.p_org_id), error: null };
    },
    from(table: string) {
      let inserted = false;
      let first = 0;
      const q: Record<string, unknown> = {};
      const keep = (...args: unknown[]) => { state.filters.push(args); return q; };
      q.select = q.limit = () => q;
      q.range = (a: number) => { first = a; return q; };
      q.eq = q.in = q.order = keep;
      q.update = () => q;
      q.insert = (row: Record<string, unknown>) => { inserted = true; state.inserts.push({ table, ...row }); return q; };
      q.maybeSingle = async () => ({ data: { role: "social_chair" }, error: null });
      q.single = async () => (table === "interchapter_workspaces"
        ? { data: { id: "w1", title: "Mixer", org_ids: ["a", "b"], chat_messages: [] }, error: null }
        : { data: {}, error: state.refuse ? { code: "42501", message: "rls" } : null });
      q.then = (done: (v: unknown) => void) => done(inserted
        ? { error: state.refuse ? { code: "42501", message: "rls" } : null }
        : { data: state.rows.slice(first), error: null });
      return q;
    },
  }),
}));

import { GET } from "@/app/api/interchapter/messages/route";
import { PATCH } from "@/app/api/interchapter/workspaces/route";

const patch = () => PATCH(new Request("http://t.test/api", { method: "PATCH", body: JSON.stringify({ id: "w1", chatMessage: "hello" }) }));

beforeEach(() => Object.assign(state, { inserts: [], filters: [], officerOf: ["b"], refuse: false, sent: [] }));

describe("the conversation between two chapters", () => {
  it("is what either of the two sent to the other, newest hundred, oldest first", async () => {
    const res = await GET(new Request("http://t.test/api?org_id=b&partner_org_id=a"));
    expect((await res.json()).map((m: { id: string }) => m.id)).toEqual(["1", "2"]);
    expect(state.filters).toContainEqual(["audience", "interchapter"]);
    expect(state.filters).toContainEqual(["org_id", ["b", "a"]]);
    expect(state.filters).toContainEqual(["created_at", { ascending: false }]);
  });

  it("gets a workspace message through the one database step", async () => {
    expect((await patch()).status).toBe(200);
    expect(state.sent).toEqual([{ p_workspace_id: "w1", p_sender_name: "Officer", p_message: "hello" }]);
    expect(state.inserts).toEqual([]);
  });

  it("does not report success when the message was refused", async () => {
    state.refuse = true;
    expect((await patch()).status).toBeGreaterThanOrEqual(400);
  });
});
