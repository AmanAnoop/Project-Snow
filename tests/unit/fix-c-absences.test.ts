import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ on: true, role: "general_member" as string | null, officer: false, found: true, rpcs: [] as unknown[] }));

vi.mock("@/lib/api-org-role", () => ({ getMemberRole: async () => state.role }));
vi.mock("@/lib/platform-feature-flags", () => ({
  getStoredFeatureFlags: async () => ({}),
  resolveOrgFeatureFlags: () => ({ absences: state.on }),
}));
vi.mock("@/lib/supabase/server", () => {
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: async (name: string, args: unknown) => {
      if (name === "has_permission") return { data: state.officer, error: null };
      state.rpcs.push([name, args]);
      return { data: null, error: null };
    },
    from: () => {
      const q: Record<string, unknown> = {};
      q.select = q.eq = q.order = q.limit = q.gte = q.lte = () => q;
      q.maybeSingle = async () => ({ data: state.found ? { settings: {} } : null, error: null });
      q.then = (done: (v: unknown) => void) => done({ data: [], error: null });
      return q;
    },
  };
  return { createClient: async () => client, createServiceClient: async () => client };
});
import { GET, POST } from "@/app/api/attendance-points/absences/route";

const get = () => GET(new Request("http://t.test/api?org_id=o1"));
const post = (body: Record<string, unknown>) => POST(new Request("http://t.test/api", { method: "POST", body: JSON.stringify({ orgId: "o1", ...body }) }));
beforeEach(() => Object.assign(state, { on: true, role: "general_member", officer: false, found: true, rpcs: [] }));

describe("excused absences", () => {
  it("lets a member ask, and passes a decision to the database", async () => {
    expect((await post({ action: "request", eventId: "e1", reason: "Exam" })).status).toBe(200);
    expect((await post({ action: "decide", absenceId: "a1", approve: true })).status).toBe(200);
    expect(state.rpcs).toEqual([
      ["request_absence", { p_event_id: "e1", p_reason: "Exam" }],
      ["decide_absence", { p_absence_id: "a1", p_approve: true }],
    ]);
  });

  it("needs a reason", async () => {
    expect((await post({ action: "request", eventId: "e1", reason: "  " })).status).toBe(400);
    expect(state.rpcs).toEqual([]);
  });

  it("is off until the chapter has absences switched on", async () => {
    state.on = false;
    expect(await (await get()).json()).toEqual({ on: false });
    expect((await post({ action: "request", eventId: "e1", reason: "Exam" })).status).toBe(403);
    expect(state.rpcs).toEqual([]);
  });

  it("refuses an event or a request from a chapter other than the one named", async () => {
    state.found = false;
    expect((await post({ action: "request", eventId: "elsewhere", reason: "Exam" })).status).toBe(404);
    expect((await post({ action: "decide", absenceId: "elsewhere", approve: true })).status).toBe(404);
    expect(state.rpcs).toEqual([]);
  });

  it("is only for members of the chapter", async () => {
    state.role = null;
    expect((await get()).status).toBe(403);
    expect((await post({ action: "request", eventId: "e1", reason: "Exam" })).status).toBe(403);
  });
});
