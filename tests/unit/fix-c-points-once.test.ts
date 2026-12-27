import { beforeEach, describe, expect, it, vi } from "vitest";
import { awardCheckInPoints } from "@/lib/attendance-points";
import { PATCH } from "@/app/api/point-requests/[id]/route";

const decision = vi.hoisted(() => ({
  result: { data: null as unknown, error: null as null | { code: string; message: string } },
  calls: [] as unknown[],
  notified: [] as Array<{ type: string }>,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "officer" } } }) },
    rpc: async (name: string, args: unknown) => {
      // The access check has its own tests (02-route-checks-6).
      if (name === "has_permission") return { data: true, error: null };
      decision.calls.push([name, args]); return decision.result;
    },
    from() {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) q[m] = () => q;
      q.single = async () => ({ data: { id: "r1", member_id: "m1", points_requested: 3, member_profiles: { user_id: "u1", full_name: "Sam" } }, error: null });
      return q;
    },
  }),
}));
vi.mock("@/lib/point-access", () => ({ getOrgRole: async () => "president", canManagePoints: () => true }));
vi.mock("@/lib/notifications", () => ({ createNotification: async (_: unknown, n: { type: string }) => { decision.notified.push(n); } }));

/** Answers each table as the database would; `entries` are the member's rows for this event. */
function client({ entries = [] as Array<{ id: string }>, insertError = null as null | { code: string; message: string } }) {
  const inserted = vi.fn();
  const supabase = {
    from(table: string) {
      let limited = false;
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order"]) q[m] = () => q;
      q.limit = () => { limited = true; return q; };
      // As the real client does: more than one row without a limit is an error.
      q.maybeSingle = async () => {
        if (table !== "member_point_entries") return { data: null, error: null };
        if (entries.length > 1 && !limited) return { data: null, error: { code: "PGRST116" } };
        return { data: entries[0] ?? null, error: null };
      };
      q.insert = async (row: unknown) => { inserted(row); return { error: insertError }; };
      q.then = (done: (v: unknown) => void) => done({ data: [], error: null });
      return q;
    },
  };
  return { supabase: supabase as never, inserted };
}

const award = (supabase: never) =>
  awardCheckInPoints({ supabase, orgId: "o1", memberId: "m1", eventId: "e1", eventType: "chapter_meeting" });

describe("check-in points", () => {
  it("name the event they came from, so the database can refuse a second award", async () => {
    const { supabase, inserted } = client({});
    expect(await award(supabase)).toEqual({ awarded: true, points: 2 });
    expect(inserted).toHaveBeenCalledWith(expect.objectContaining({ source_key: "checkin:e1" }));
  });

  it("report the other scan's award as already given", async () => {
    const { supabase } = client({ insertError: { code: "23505", message: "duplicate key" } });
    expect(await award(supabase)).toEqual({ awarded: false, points: 0, reason: "already_awarded" });
  });

  it("add nothing when a member already has two entries for the event", async () => {
    const { supabase, inserted } = client({ entries: [{ id: "a" }, { id: "b" }] });
    expect(await award(supabase)).toMatchObject({ awarded: false, reason: "already_awarded" });
    expect(inserted).not.toHaveBeenCalled();
  });
});

describe("deciding a point request", () => {
  const decide = (action: string, denialReason?: string) => PATCH(
    new Request("http://t.test/api", { method: "PATCH", body: JSON.stringify({ orgId: "o1", action, denialReason }) }),
    { params: Promise.resolve({ id: "r1" }) });

  beforeEach(() => { decision.calls.length = 0; decision.notified.length = 0; });

  it.each([["approve", undefined, true, null, "points_approved"], ["deny", "No proof", false, "No proof", "points_denied"]])(
    "%s is one database step and one notification", async (action, reason, approve, sent, type) => {
      decision.result = { data: { outcome: approve ? "approved" : "denied", request: { id: "r1" }, entry: { id: "e" } }, error: null };
      expect((await decide(action as string, reason as string | undefined)).status).toBe(200);
      expect(decision.calls).toEqual([["decide_point_request", { p_org_id: "o1", p_request_id: "r1", p_approve: approve, p_reason: sent }]]);
      expect(decision.notified).toMatchObject([{ type }]);
    });

  it("tells the second reviewer it was already decided and notifies nobody", async () => {
    decision.result = { data: { outcome: "already_reviewed" }, error: null };
    expect((await decide("approve")).status).toBe(409);
    expect(decision.notified).toEqual([]);
  });

  it("notifies nobody when the save fails", async () => {
    decision.result = { data: null, error: { code: "XX000", message: "boom" } };
    expect((await decide("approve")).status).toBe(500);
    expect(decision.notified).toEqual([]);
  });
});
