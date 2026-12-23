/**
 * Small in-memory stand-in for the two Supabase clients, used by the 02 tests.
 * It applies filters for real, so a route that forgets one reads the wrong
 * rows here too, and it records which client made each write.
 *
 * It does not know about database access rules. Those are proved in
 * supabase/tests/database/02_access_gaps.test.sql.
 */
type Row = Record<string, unknown>;

export interface Write {
  client: "user" | "service";
  table: string;
  op: "insert" | "update" | "upsert" | "delete";
  values: Row | Row[];
}

export interface FakeDb {
  userId: string | null;
  tables: Record<string, Row[]>;
  writes: Write[];
  /** `table.op` that should fail, e.g. "payment_items.update". */
  failOn: Set<string>;
}

export function createFakeDb(): FakeDb {
  return { userId: "u1", tables: {}, writes: [], failOn: new Set() };
}

export function writesTo(db: FakeDb, table: string): Write[] {
  return db.writes.filter((w) => w.table === table);
}

let nextId = 0;

export function fakeClient(db: FakeDb, client: "user" | "service") {
  function from(table: string) {
    const tests: Array<(row: Row) => boolean> = [];
    let op: "select" | Write["op"] = "select";
    let values: Row | Row[] = {};

    // Filters on an embedded table ("housing_rooms.org_id") are left out.
    const where = (column: string, test: (value: unknown) => boolean) => {
      if (!column.includes(".")) tests.push((row) => test(row[column]));
      return query;
    };

    function run(): { data: Row[] | null; error: { message: string } | null } {
      if (op !== "select") {
        db.writes.push({ client, table, op, values });
      }
      if (db.failOn.has(`${table}.${op}`)) return { data: null, error: { message: "db failure" } };
      const rows = (db.tables[table] ??= []);
      if (op === "insert" || op === "upsert") {
        const added = [values].flat().map((v) => ({ id: `new-${(nextId += 1)}`, ...v }));
        rows.push(...added);
        return { data: added, error: null };
      }
      const matched = rows.filter((row) => tests.every((test) => test(row)));
      if (op === "delete") db.tables[table] = rows.filter((row) => !matched.includes(row));
      if (op === "update") matched.forEach((row) => Object.assign(row, values));
      return { data: matched, error: null };
    }

    const one = async () => {
      const { data, error } = run();
      return { data: data?.[0] ?? null, error };
    };
    const write = (kind: Write["op"]) => (v: Row | Row[] = {}) => {
      op = kind;
      values = v;
      return query;
    };

    const query = {
      select: () => query,
      insert: write("insert"),
      update: write("update"),
      upsert: write("upsert"),
      delete: write("delete"),
      eq: (c: string, v: unknown) => where(c, (x) => x === v),
      neq: (c: string, v: unknown) => where(c, (x) => x !== v),
      in: (c: string, v: unknown[]) => where(c, (x) => v.includes(x)),
      not: (c: string, _in: "in", list: string) => where(c, (x) => !list.replace(/[()]/g, "").split(",").includes(String(x))),
      or: () => query,
      order: () => query,
      limit: () => query,
      single: one,
      maybeSingle: one,
      then: (resolve: (r: ReturnType<typeof run>) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return query;
  }

  return { from, auth: { getUser: async () => ({ data: { user: db.userId ? { id: db.userId } : null } }) } };
}
