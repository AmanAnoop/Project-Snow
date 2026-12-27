import { beforeEach, describe, expect, it, vi } from "vitest";
import { proposalAnswers } from "@/lib/interchapter-answers";

const state = vi.hoisted(() => ({ status: "pending", updates: 0, broken: false, saved: true }));

vi.mock("@/app/api/interchapter/module-off", () => ({ moduleOff: async () => null }));
vi.mock("@/lib/api-org-role", () => ({ requirePermission: async () => null }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from() {
      let updating = false;
      const q: Record<string, unknown> = {};
      q.select = q.eq = () => q;
      q.update = () => { updating = true; state.updates += 1; return q; };
      q.maybeSingle = q.single = async () => {
        if (updating) return { data: state.saved ? { id: "p1" } : null, error: null };
        if (state.broken) return { data: null, error: { message: "no" } };
        return { data: { proposing_org_id: "a", target_org_id: "b", status: state.status }, error: null };
      };
      return q;
    },
  }),
}));

import { PATCH } from "@/app/api/interchapter/proposals/route";

const answer = (orgId: string, status: string) =>
  PATCH(new Request("http://t.test/api", { method: "PATCH", body: JSON.stringify({ id: "p1", orgId, status }) }));
const p = (status: string) => ({ proposing_org_id: "a", target_org_id: "b", status });

beforeEach(() => Object.assign(state, { status: "pending", updates: 0, broken: false, saved: true }));

describe("who may answer a proposal", () => {
  it.each([
    ["pending", ["cancelled"], ["accepted", "declined", "counter_proposed"]],
    ["counter_proposed", ["accepted", "declined", "cancelled"], ["declined"]],
    ["accepted", ["cancelled"], ["declined"]],
    ["declined", [], []],
    ["cancelled", [], []],
  ])("%s: the sender and the chapter asked", (status, sender, asked) => {
    expect(proposalAnswers(p(status), "a")).toEqual(sender);
    expect(proposalAnswers(p(status), "b")).toEqual(asked);
    expect(proposalAnswers(p(status), "c")).toEqual([]);
  });
});

describe("the route", () => {
  it("never lets the sender accept, and says why", async () => {
    const res = await answer("a", "accepted");
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/other chapter/i);
    expect(state.updates).toBe(0);
  });

  it("lets only the sender cancel", async () => {
    expect((await answer("b", "cancelled")).status).toBe(403);
    expect((await answer("a", "cancelled")).status).toBe(200);
  });

  it("refuses a chapter outside the proposal and a made-up answer", async () => {
    expect((await answer("c", "accepted")).status).toBe(403);
    expect((await answer("b", "approved")).status).toBe(400);
    expect(state.updates).toBe(0);
  });

  it("stops when the proposal can't be read", async () => {
    state.broken = true;
    expect((await answer("b", "accepted")).status).toBeGreaterThanOrEqual(400);
    expect(state.updates).toBe(0);
  });

  it("does not report success when no row was saved", async () => {
    state.saved = false;
    expect((await answer("b", "accepted")).status).toBe(403);
  });
});
