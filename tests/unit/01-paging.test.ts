import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { fetchAllRows, fetchPage, pageQuery } from "@/lib/supabase/paging";

interface Row { id: number; amount: number }

/**
 * The real Supabase client over a pretend server that, like the project,
 * never returns more than `cap` rows. `afterPage` changes the table mid-load.
 */
function server(total: number, { cap = 1000, afterPage, failOnPage }: { cap?: number; afterPage?: (rows: Row[]) => Row[]; failOnPage?: number } = {}) {
  let rows: Row[] = Array.from({ length: total }, (_, i) => ({ id: (i + 1) * 10, amount: 1 }));
  const requests: URL[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push(url);
    if (requests.length === failOnPage) return Response.json({ code: "57014", message: "timeout" }, { status: 400 });
    const after = Number(url.searchParams.get("id")?.replace("gt.", "") ?? 0);
    const left = rows.filter((r) => r.id > after).sort((a, b) => a.id - b.id);
    const page = left.slice(0, Math.min(cap, Number(url.searchParams.get("limit") ?? Infinity)));
    if (afterPage && requests.length === 1) rows = afterPage(rows);
    const counted = new Headers(init?.headers).get("prefer")?.includes("count=exact");
    return Response.json(page, { headers: { "content-range": `0-${page.length - 1}/${counted ? left.length : "*"}` } });
  };
  return { db: createClient("https://t.test", "key", { global: { fetch } }), requests };
}

describe("fetchAllRows", () => {
  /** Real example: total every charge in a chapter. */
  it("totals 148 members with 7 charges each, past the 1,000 row limit", async () => {
    const { db, requests } = server(148 * 7);
    const { data, error } = await fetchAllRows(() => db.from("payments").select("id, amount").eq("org_id", "o1"));
    expect(error).toBeNull();
    expect(data?.reduce((sum, r) => sum + r.amount, 0)).toBe(1036);
    expect(requests.every((u) => u.searchParams.get("org_id") === "eq.o1" && u.searchParams.get("order") === "id.asc")).toBe(true);
  });

  it.each([0, 1, 999, 1000, 1001, 2000])("loads exactly %i rows", async (n) => {
    const { db } = server(n);
    expect((await fetchAllRows(() => db.from("payments").select("id"))).data).toHaveLength(n);
  });

  it.each([1, 100, 500, 999])("loads everything without a count when the project returns only %i rows at a time", async (cap) => {
    const total = Math.min(1036, cap * 12);
    const { db } = server(total, { cap });
    const { data, error } = await fetchAllRows(() => db.from("payments").select("id"));
    expect(error).toBeNull();
    expect(new Set(data?.map((r) => r.id)).size).toBe(total);
  });

  it("stops only at an empty page without a count, and at the count with one", async () => {
    const plain = server(20); const counted = server(20);
    await fetchAllRows(() => plain.db.from("payments").select("id"));
    await fetchAllRows(() => counted.db.from("payments").select("id", { count: "exact" }));
    expect([plain.requests.length, counted.requests.length]).toEqual([2, 1]);
  });

  /** Answers each request with the next page, ignoring the cursor. Fails the test rather than hang. */
  function scripted(pages: Array<Array<{ id: number | string | null }>>, count: number | null = null) {
    let calls = 0;
    const query = {
      gt: () => query, order: () => query, limit: () => query,
      then: (resolve: (v: unknown) => unknown) => {
        if (++calls > 10) throw new Error("fetchAllRows did not stop");
        return Promise.resolve({ data: pages[Math.min(calls, pages.length) - 1], error: null, count }).then(resolve);
      },
    };
    return { build: () => query as never, calls: () => calls };
  }

  it.each([
    ["the same page comes back", [[{ id: 1 }, { id: 2 }]]],
    ["the last id repeats", [[{ id: 1 }, { id: 2 }], [{ id: 2 }]]],
    ["the list goes round in a circle", [[{ id: 1 }], [{ id: 2 }], [{ id: 1 }]]],
    ["the key is not unique, which could lose rows", [[{ id: 1 }, { id: 1 }], []]],
  ])("reports an error when %s", async (_name, pages) => {
    const { build, calls } = scripted(pages);
    const { data, error } = await fetchAllRows(build);
    expect(data).toBeNull();
    expect(error?.message).toMatch(/unique/);
    expect(calls()).toBeLessThanOrEqual(3);
  });

  it("reports an error when a count says there are rows but none arrive", async () => {
    const { data, error } = await fetchAllRows(scripted([[]], 5).build);
    expect(data).toBeNull();
    expect(error?.message).toMatch(/5/);
  });

  it("neither skips nor repeats rows when some are deleted or added mid-load", async () => {
    const removed = server(1036, { afterPage: (rows) => rows.slice(1) });
    const a = await fetchAllRows(() => removed.db.from("payments").select("id"));
    expect(a.data).toHaveLength(1036);
    const added = server(1036, { afterPage: (rows) => [{ id: 5, amount: 1 }, ...rows] });
    const b = await fetchAllRows(() => added.db.from("payments").select("id"));
    expect(new Set(b.data?.map((r) => r.id)).size).toBe(1036);
    expect(b.data).toHaveLength(1036);
  });

  it("keeps going when the project returns fewer rows than asked and a count is given", async () => {
    const { db } = server(1036, { cap: 500 });
    expect((await fetchAllRows(() => db.from("payments").select("id", { count: "exact" }))).data).toHaveLength(1036);
  });

  it("reports an error instead of a partial list", async () => {
    const { db } = server(1036, { failOnPage: 2 });
    const { data, error } = await fetchAllRows(() => db.from("payments").select("id"));
    expect(data).toBeNull();
    expect(error?.code).toBe("57014");
  });

  it("reports an error instead of cutting off past the safety limit", async () => {
    const over = server(2001); const exact = server(2000);
    expect((await fetchAllRows(() => over.db.from("payments").select("id"), { maxRows: 2000 })).data).toBeNull();
    expect((await fetchAllRows(() => exact.db.from("payments").select("id"), { maxRows: 2000 })).data).toHaveLength(2000);
  });

  it("reports an error when the key was not selected", async () => {
    const { db } = server(1036);
    const { data, error } = await fetchAllRows(() => db.from("payments").select("amount"), { key: "missing" });
    expect(data).toBeNull();
    expect(error?.message).toMatch(/missing/);
  });
});

function table(total: number, { withCount = false } = {}) {
  const rows = Array.from({ length: total }, (_, i) => ({ id: i }));
  return vi.fn(async (from: number, to: number) => ({
    data: rows.slice(from, Math.min(to + 1, from + 1000)), error: null, count: withCount ? total : null,
  }));
}

describe("fetchPage", () => {
  it("returns one page with the full total", async () => {
    const { data } = await fetchPage(table(120, { withCount: true }), { page: 3, pageSize: 50 });
    expect(data?.rows.map((r) => r.id)).toEqual(Array.from({ length: 20 }, (_, i) => 100 + i));
    expect(data).toMatchObject({ page: 3, pageSize: 50, total: 120, pageCount: 3, hasMore: false });
  });

  it("gives an empty page and the real total when the page is past the end", async () => {
    const query = vi.fn(async (from: number) => from > 0
      ? { data: null, count: null, error: { code: "PGRST103", message: "Requested range not satisfiable" } }
      : { data: [{ id: 1 }], count: 120, error: null });
    const { data, error } = await fetchPage(query, { page: 9, pageSize: 50 });
    expect(error).toBeNull();
    expect(data).toMatchObject({ rows: [], total: 120, hasMore: false });
  });

  it("refuses a query without a count, because the total would be a guess", async () => {
    expect((await fetchPage(table(5), { page: 1, pageSize: 50 })).error?.message).toMatch(/count/);
  });

  it("refuses a page bigger than the project returns, which would lose rows", async () => {
    expect((await fetchPage(table(3000, { withCount: true }), { page: 1, pageSize: 2000 })).error?.message).toMatch(/1000/);
  });

  it("checks page numbers from the address", () => {
    expect(pageQuery.parse({})).toEqual({ page: 1, page_size: 50 });
    expect(pageQuery.parse({ page: "2", page_size: "100" })).toEqual({ page: 2, page_size: 100 });
    expect(pageQuery.safeParse({ page: "0" }).success).toBe(false);
    expect(pageQuery.safeParse({ page_size: "5000" }).success).toBe(false);
  });
});
