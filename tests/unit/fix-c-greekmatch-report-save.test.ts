import { beforeEach, describe, expect, it, vi } from "vitest";

// `broken` names the table whose write fails.
const state = vi.hoisted(() => ({ broken: "", orgId: "o1" as string | null, writes: [] as string[] }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from(table: string) {
      const write = async () => {
        if (state.broken === table) return { error: { message: "write failed" } };
        state.writes.push(table);
        return { error: null };
      };
      return { insert: write, upsert: write };
    },
  }),
}));
vi.mock("@/lib/active-org-membership-server", () => ({
  loadActiveMembershipServer: async () => (state.orgId ? { orgId: state.orgId } : null),
}));

import { POST } from "@/app/api/greekmatch/interactions/route";

const send = (action: string) => POST(new Request("http://t.test/api", {
  method: "POST", body: JSON.stringify({ targetUserId: "u2", action, reportReason: "Rude" }),
}));

beforeEach(() => { state.broken = ""; state.orgId = "o1"; state.writes = []; });

describe.each([["report", "audit_logs"], ["block", "greekmatch_blocks"]])("a %s", (action, table) => {
  it("succeeds once it is saved", async () => {
    expect((await send(action)).status).toBe(200);
    expect(state.writes).toEqual([table, "greekmatch_interactions"]);
  });

  it("is an error, with nothing else changed, when it can't be saved", async () => {
    state.broken = table;
    expect((await send(action)).status).toBe(500);
    expect(state.writes).toEqual([]);
  });
});

describe("a report from someone with no chapter", () => {
  it("is refused and says why", async () => {
    state.orgId = null;
    const res = await send("report");
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/chapter/i);
    expect(state.writes).toEqual([]);
  });
});

describe.each(["report", "block"])("a %s that is saved when the second write fails", (action) => {
  it("is reported as sent, so nobody sends it twice", async () => {
    state.broken = "greekmatch_interactions";
    const res = await send(action);
    expect(res.status).toBe(200);
    expect(state.writes).toEqual([action === "report" ? "audit_logs" : "greekmatch_blocks"]);
  });
});

describe("a like that can't be saved", () => {
  it("is still an error", async () => {
    state.broken = "greekmatch_interactions";
    expect((await send("like")).status).toBe(500);
  });
});
