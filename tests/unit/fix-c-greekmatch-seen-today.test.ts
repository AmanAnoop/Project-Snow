import { afterEach, describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({ rows: [] as Array<{ target_id: string; created_at: string }> }));

vi.mock("@/lib/active-org-membership-server", () => ({ loadActiveMembershipServer: async () => ({ orgId: "o1", orgType: "fraternity" }) }));
vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: async () => ({}),
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    rpc: async () => ({ data: [], error: null }),
    from(table: string) {
      const q: Record<string, unknown> = {};
      q.select = q.eq = () => q;
      q.maybeSingle = async () => ({
        data: table === "organizations" ? { campus: "Sample U", timezone: "America/Los_Angeles" } : { org_id: "o1", is_active: true, paused: false, photos: [] },
        error: null,
      });
      q.then = (done: (v: unknown) => void) => done({ data: seen.rows, error: null });
      return q;
    },
  }),
}));

import { GET } from "@/app/api/greekmatch/discover/route";

afterEach(() => vi.useRealTimers());

describe("profiles seen today", () => {
  it("counts only today, by the chapter's own clock", async () => {
    vi.useFakeTimers({ now: new Date("2027-03-02T09:00:00Z") }); // 1 am in Los Angeles
    seen.rows = [
      { target_id: "a", created_at: "2027-03-02T08:30:00Z" }, // today there
      { target_id: "b", created_at: "2027-03-02T07:30:00Z" }, // last night there
      { target_id: "c", created_at: "2027-01-01T12:00:00Z" },
    ];
    expect((await (await GET()).json()).seenCount).toBe(1);
  });
});
