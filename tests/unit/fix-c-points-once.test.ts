import { describe, expect, it, vi } from "vitest";
import { awardCheckInPoints } from "@/lib/attendance-points";
import { PATCH } from "@/app/api/point-requests/[id]/route";

const approval = vi.hoisted(() => ({ finishedWith: null as null | string }));

/** A request still marked pending although its award already exists. */
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "officer" } } }) },
    from(table: string) {
      let inserting = false;
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) q[m] = () => q;
      q.insert = () => { inserting = true; return q; };
      q.update = (row: { point_entry_id?: string }) => { approval.finishedWith = row.point_entry_id ?? null; return q; };
      q.single = async () => {
        if (table !== "member_point_entries") return { data: { id: "r1", status: "pending", member_id: "m1", points_requested: 3 }, error: null };
        return inserting ? { data: null, error: { code: "23505", message: "duplicate key" } } : { data: { id: "first-entry" }, error: null };
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/point-access", () => ({ getOrgRole: async () => "president", canManagePoints: () => true }));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => {} }));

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

describe("approving a point request", () => {
  it("finishes with the award that already exists instead of adding one", async () => {
    const res = await PATCH(new Request("http://t.test/api", { method: "PATCH", body: JSON.stringify({ orgId: "o1", action: "approve" }) }),
      { params: Promise.resolve({ id: "r1" }) });
    expect(res.status).toBe(200);
    expect(approval.finishedWith).toBe("first-entry");
  });
});
