import { beforeEach, expect, it, vi } from "vitest";

type Row = Record<string, unknown> & { id: string };
const ORG = "11111111-1111-4111-8111-111111111111";
let tables: Record<string, Row[]>;
let reads: Array<{ table: string; after: string | null; orderedBy: string | null }>;
/** Fails this table's read number n (1 is the first page). */
let failAt: { table: string; page: number } | null;

/** Like the hosted project: at most 1,000 rows for each query, whatever is asked. */
const client = {
  auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
  rpc: async () => ({ data: true, error: null }),
  from(table: string) {
    let after: string | null = null, orderedBy: string | null = null, most = 1000;
    const query = {
      select: () => query, eq: () => query, in: () => query,
      gt: (_column: string, value: string) => { after = value; return query; },
      order: (column: string) => { orderedBy = column; return query; },
      limit: (n: number) => { most = Math.min(1000, n); return query; },
      then: (done: (r: unknown) => unknown) => {
        reads.push({ table, after, orderedBy });
        const page = reads.filter((r) => r.table === table).length;
        if (failAt?.table === table && failAt.page === page) return Promise.resolve({ data: null, error: { code: "57014", message: "canceling statement" } }).then(done);
        const rows = [...tables[table]].sort((a, b) => a.id.localeCompare(b.id)).filter((r) => after === null || r.id > after);
        return Promise.resolve({ data: rows.slice(0, most), error: null }).then(done);
      },
    };
    return query;
  },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client, createServiceClient: async () => client }));
import { GET } from "@/app/api/member-points/export/route";

const id = (kind: string, n: number) => `${kind}-${String(n).padStart(6, "0")}`;
const download = () => GET(new Request(`https://t.test/api/member-points/export?org_id=${ORG}`));

beforeEach(() => {
  reads = [];
  failAt = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
  tables = {
    member_profiles: Array.from({ length: 1201 }, (_, i) => ({ id: id("m", i), full_name: `Sam Person${String(i).padStart(4, "0")}` })),
    // 2,500 entries of 2 points for the first member, spread over three pages, and one for the last.
    member_point_entries: [
      ...Array.from({ length: 2500 }, (_, i) => ({ id: id("e", i), member_id: id("m", 0), points: 2, entry_type: "earned", category: "Service" })),
      { id: id("e", 9999), member_id: id("m", 1200), points: 7, entry_type: "earned", category: null },
    ],
  };
});

it("adds up every entry and lists every member, past the first page of each", async () => {
  const res = await download();
  expect(res.status).toBe(200);
  const lines = (await res.text()).split("\n");
  expect(lines).toHaveLength(1 + 1201);
  expect(lines[1]).toBe('"Person0000","Sam Person0000",5000,5000');
  expect(lines[1201]).toBe('"Person1200","Sam Person1200",7,7');
  expect(reads.filter((r) => r.table === "member_point_entries").length).toBeGreaterThanOrEqual(3);
  expect(reads.every((r) => r.orderedBy === "id")).toBe(true);
});

it.each(["member_profiles", "member_point_entries"])("sends no file when the second page of %s fails", async (table) => {
  failAt = { table, page: 2 };
  const res = await download();
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: "Couldn't make the file. Try again." });
});
