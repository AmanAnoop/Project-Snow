import { z } from "zod";

/**
 * The most rows the project returns for one query, whatever `.limit()` says
 * (`max_rows` in supabase/config.jsonc, and Supabase's default when hosted).
 * Anything past it is left out without an error, so a list that can grow
 * must use one of the two helpers below.
 */
export const PROJECT_MAX_ROWS = 1000;

interface QueryError { message: string; code?: string }
interface QueryResult<T> { data: T[] | null; error: QueryError | null; count?: number | null }
type RangeQuery<T> = (from: number, to: number) => PromiseLike<QueryResult<T>>;
type Result<T> = { data: T; error: null } | { data: null; error: QueryError };

/** The parts of a Supabase select this needs. */
interface KeyedQuery<T> extends PromiseLike<QueryResult<T>> {
  gt(column: string, value: unknown): KeyedQuery<T>;
  order(column: string, options: { ascending: boolean }): KeyedQuery<T>;
  limit(count: number): KeyedQuery<T>;
}

/**
 * Loads every row that matches, a page at a time. Returns the list or an
 * error, never a part that looks whole.
 *
 *   const { data, error } = await fetchAllRows(() =>
 *     supabase.from("payments").select("id, amount").eq("org_id", orgId));
 *
 * Pass a function that builds the select with its filters, and nothing else:
 * no order, limit or range. Rows come back ordered by `key`, a unique column
 * that must be selected; sort them afterwards. Each page starts after the
 * last key, so rows added or deleted meanwhile cannot shift the others.
 * It is still several reads, not one snapshot: total money that must be exact
 * in the database.
 *
 * A short page does not prove the end, because the project may return fewer
 * rows than asked. So it reads on until a page is empty, or, when the select
 * asks for `{ count: "exact" }`, until the count is reached (one request
 * fewer). A key that repeats is an error: the list would loop or lose rows.
 */
export async function fetchAllRows<T>(
  build: () => KeyedQuery<T>,
  options: { key?: string; maxRows?: number } = {},
): Promise<Result<T[]>> {
  const { key = "id", maxRows = 50_000 } = options;
  const rows: T[] = [];
  const seen = new Set<unknown>();
  let last: unknown;
  for (;;) {
    let query = build();
    if (last !== undefined) query = query.gt(key, last);
    const { data, error, count } = await query.order(key, { ascending: true }).limit(PROJECT_MAX_ROWS);
    if (error) return { data: null, error };
    const page = data ?? [];
    // With the cursor applied, a count covers what is left from this page on.
    if (page.length === 0) {
      return count ? { data: null, error: { message: `Stopped with ${count} rows left to load` } } : { data: rows, error: null };
    }
    for (const row of page) {
      last = (row as Record<string, unknown>)[key];
      if (last === undefined || last === null) {
        return { data: null, error: { message: `fetchAllRows needs the column "${key}" in the select` } };
      }
      if (seen.has(last)) {
        return { data: null, error: { message: `fetchAllRows met the same "${key}" twice; the key must be unique` } };
      }
      seen.add(last);
      rows.push(row);
    }
    if (rows.length > maxRows) {
      return { data: null, error: { message: `The list has more than ${maxRows} rows; narrow the query or total it in the database` } };
    }
    if (typeof count === "number" && page.length >= count) return { data: rows, error: null };
  }
}

export interface Page<T> {
  rows: T[];
  page: number;
  pageSize: number;
  total: number;
  pageCount: number;
  hasMore: boolean;
}

/** `?page=2&page_size=50` for a route's `query`; merge with `.extend({ org_id: uuid })`. */
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * One page for a screen, with the true total. The select must ask for a count:
 *
 *   const { data, error } = await fetchPage((from, to) =>
 *     supabase.from("payments").select("id, amount", { count: "exact" })
 *       .eq("org_id", orgId).order("created_at", { ascending: false }).order("id").range(from, to),
 *     { page: query.page, pageSize: query.page_size });
 */
export async function fetchPage<T>(query: RangeQuery<T>, { page, pageSize }: { page: number; pageSize: number }): Promise<Result<Page<T>>> {
  if (pageSize > PROJECT_MAX_ROWS) {
    return { data: null, error: { message: `A page can hold at most ${PROJECT_MAX_ROWS} rows` } };
  }
  const from = (page - 1) * pageSize;
  let result = await query(from, from + pageSize - 1);
  // Past the last page (rows were deleted, or an old link): empty, with the real total.
  if (result.error?.code === "PGRST103" && from > 0) {
    result = { ...(await query(0, 0)) };
    if (!result.error) result.data = [];
  }
  if (result.error) return { data: null, error: result.error };
  if (typeof result.count !== "number") {
    return { data: null, error: { message: 'fetchPage needs select(..., { count: "exact" })' } };
  }
  const rows = result.data ?? [];
  const total = result.count;
  return {
    data: { rows, page, pageSize, total, pageCount: Math.max(1, Math.ceil(total / pageSize)), hasMore: from + rows.length < total && rows.length > 0 },
    error: null,
  };
}
