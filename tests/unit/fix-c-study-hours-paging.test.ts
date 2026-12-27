import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], user: "u1" as string | null }));

/** Returns at most 1,000 rows a time, as the project does. */
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user ? { id: state.user } : null } }) },
    from: () => {
      let rows = [...state.rows] as Row[];
      let range: [number, number] | null = null;
      let limit = 1000;
      const orders: Array<[string, boolean]> = [];
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = (col: string, value: unknown) => { rows = rows.filter((r) => r[col] === value); return q; };
      q.gt = (col: string, value: string) => { rows = rows.filter((r) => String(r[col]) > value); return q; };
      q.order = (col: string, o: { ascending: boolean }) => { orders.push([col, o.ascending]); return q; };
      q.limit = (n: number) => { limit = Math.min(n, 1000); return q; };
      q.range = (from: number, to: number) => { range = [from, to]; return q; };
      q.then = (done: (v: unknown) => void) => {
        rows.sort((a, b) => {
          for (const [col, asc] of orders) {
            const d = String(a[col]).localeCompare(String(b[col]));
            if (d) return asc ? d : -d;
          }
          return 0;
        });
        const page = range ? rows.slice(range[0], range[1] + 1) : rows.slice(0, limit);
        done({ data: page, error: null, count: rows.length });
      };
      return q;
    },
  }),
}));

import { GET } from "@/app/api/study-hours/route";

const get = async (query: string) => (await GET(new Request(`http://t.test/api/study-hours?${query}`))).json();

beforeEach(() => {
  state.user = "u1";
  // 1,234 one-and-a-half hour sessions; every third one verified. Sam has 1,000 of them.
  state.rows = Array.from({ length: 1234 }, (_, i) => ({
    id: `s${String(i).padStart(5, "0")}`,
    org_id: "org-1",
    member_id: i < 1000 ? "sam" : "jo",
    session_date: `2026-${String((i % 12) + 1).padStart(2, "0")}-01`,
    hours: 1.5,
    verified_at: i % 3 === 0 ? "2026-12-01T00:00:00Z" : null,
    member_profiles: { full_name: i < 1000 ? "Sam" : "Jo" },
  }));
  state.rows.push({ id: "other", org_id: "org-2", member_id: "x", session_date: "2026-01-01", hours: 99, verified_at: null });
});

describe("study hours list", () => {
  it("totals every entry, not the page shown", async () => {
    const body = await get("org_id=org-1");
    expect(body.rows).toHaveLength(50);
    expect(body.hasMore).toBe(true);
    expect(body.totals).toMatchObject({ hours: 1851, verified: 618, sessions: 1234 });
    expect(body.totals.leaders).toEqual([
      { memberId: "sam", name: "Sam", hours: 1500, verified: 501, sessions: 1000 },
      { memberId: "jo", name: "Jo", hours: 351, verified: 117, sessions: 234 },
    ]);
  });

  it("reaches the oldest entry, newest first, with no repeats", async () => {
    const seen: string[] = [];
    let last = "9999";
    for (let page = 1; ; page++) {
      const body = await get(`org_id=org-1&page=${page}`);
      for (const r of body.rows) {
        expect(r.session_date <= last).toBe(true);
        last = r.session_date;
        seen.push(r.id);
      }
      if (!body.hasMore) break;
    }
    expect(new Set(seen).size).toBe(1234);
  });

  it("turns away a signed-out visitor and a bad page number", async () => {
    expect((await GET(new Request("http://t.test/api/study-hours?org_id=org-1&page=0"))).status).toBe(400);
    state.user = null;
    expect((await GET(new Request("http://t.test/api/study-hours?org_id=org-1"))).status).toBe(401);
  });
});
