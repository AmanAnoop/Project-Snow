/**
 * Small in-memory stand-in for the two Supabase clients, used by the 02 tests.
 * It applies filters for real, so a route that forgets one reads the wrong
 * rows here too, and it records which client made each write.
 *
 * It answers has_permission() from the app's role map, which matches
 * role_permissions (checked in tests/unit/03-permissions.test.ts). It does not know about
 * database access rules. Those are proved in
 * supabase/tests/database/02_access_gaps.test.sql.
 */
import { can, type Permission, type RoleName } from "@/lib/permissions";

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
  /** Tables whose rows the signed-in person can't see or change. */
  hidden?: string[];
  /** Tables the signed-in person can read but not change. */
  readOnly?: string[];
  /** One unique index per table: the columns that together may appear once. Rows missing one of them don't count. */
  unique?: Record<string, string[]>;
  /** Permissions the signed-in person holds through a seat today. */
  seats?: Permission[];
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

    function run(): { data: Row[] | null; error: { message: string; code?: string } | null; count?: number } {
      if (op !== "select") {
        db.writes.push({ client, table, op, values });
      }
      if (db.failOn.has(`${table}.${op}`)) return { data: null, error: { message: "db failure" } };
      const rows = (db.tables[table] ??= []);
      if (op === "insert" || op === "upsert") {
        const added = [values].flat().map((v) => ({ id: `new-${(nextId += 1)}`, ...v }));
        const index = db.unique?.[table];
        const taken = index && op === "insert" && added.some((row: Row) =>
          index.every((column) => row[column] != null) && rows.some((old) => index.every((column) => old[column] === row[column])));
        if (taken) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
        rows.push(...added);
        return { data: added, error: null };
      }
      const kept = op === "select" ? db.hidden : [...(db.hidden ?? []), ...(db.readOnly ?? [])];
      const hidden = client === "user" && (kept ?? []).includes(table);
      const matched = hidden ? [] : rows.filter((row) => tests.every((test) => test(row)));
      if (op === "delete") db.tables[table] = rows.filter((row) => !matched.includes(row));
      if (op === "update") matched.forEach((row) => Object.assign(row, values));
      return { data: matched, error: null, count: matched.length };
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
      lt: (c: string, v: string) => where(c, (x) => x != null && String(x) < v),
      gte: (c: string, v: string) => where(c, (x) => x != null && String(x) >= v),
      lte: (c: string, v: string) => where(c, (x) => x != null && String(x) <= v),
      in: (c: string, v: unknown[]) => where(c, (x) => v.includes(x)),
      is: (c: string, v: boolean | null) => where(c, (x) => (v === null ? x == null : x === v)),
      not: (c: string, _op: "in" | "is", list: string | null) =>
        where(c, (x) => (list === null ? x != null : !list.replace(/[()]/g, "").split(",").includes(String(x)))),
      or: () => query,
      order: () => query,
      limit: () => query,
      single: one,
      maybeSingle: one,
      then: (resolve: (r: ReturnType<typeof run>) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return query;
  }

  // post_housing_rent(), as migration 288 defines it: a charge is written only
  // when the member has none for any of its months.
  function postRent(args: { p_org_id?: string; p_item_id?: string; p_charges?: Row[] }) {
    if (db.failOn.has("rpc.post_housing_rent")) return { data: null, error: { message: "db failure" } };
    const held = (db.tables.housing_rent_months ??= []);
    const written: Row[] = [];
    let changed = 0;
    for (const c of args.p_charges ?? []) {
      const months = c.months as string[];
      // Migration 296: the stay and the room's price must still be what the plan saw.
      const seen = c.seen as Row | null | undefined;
      const stay = (db.tables.housing_assignments ?? []).find((a) => a.id === c.assignment_id);
      const price = (stay?.housing_rooms as Row | undefined)?.monthly_rent ?? null;
      if (seen && (!stay || seen.room_rent !== price
        || ["room_id", "move_in", "move_out", "rent_amount", "rent_period"].some((key) => seen[key] !== stay[key]))) { changed += 1; continue; }
      if (held.some((h) => h.member_id === c.member_id && months.includes(String(h.month)))) continue;
      const payment: Row = {
        id: `new-${(nextId += 1)}`, org_id: args.p_org_id, member_id: c.member_id, payment_item_id: args.p_item_id,
        amount: c.amount, due_date: c.due_date, housing_assignment_id: c.assignment_id, rent_period: c.period, rent_months: months,
      };
      (db.tables.payments ??= []).push(payment);
      for (const month of months) {
        held.push({ id: `new-${(nextId += 1)}`, org_id: args.p_org_id, member_id: c.member_id, month, payments: { housing_assignment_id: c.assignment_id } });
      }
      written.push(payment);
    }
    if (written.length > 0) db.writes.push({ client, table: "payments", op: "insert", values: written });
    return { data: { created: written.length, skipped: (args.p_charges ?? []).length - written.length - changed, changed }, error: null };
  }

  // return_team_equipment(), as migration 305 defines it: both tables change or neither does.
  function returnEquipment(args: { p_org_id?: string; p_assignment_ids?: string[]; p_condition?: string }) {
    if (db.failOn.has("rpc.return_team_equipment")) return { data: null, error: { message: "db failure" } };
    const ours = (id: unknown) => (db.tables.sports_equipment ?? []).find((e) => e.id === id && e.org_id === args.p_org_id);
    const found = (db.tables.sports_equipment_assignments ?? []).filter((a) => (args.p_assignment_ids ?? []).includes(String(a.id)) && ours(a.equipment_id));
    const open = found.filter((a) => !a.returned_at);
    for (const a of open) {
      Object.assign(a, { returned_at: "2027-01-01", condition: args.p_condition });
      const item = ours(a.equipment_id)!;
      item.quantity_available = Number(item.quantity_available) + 1;
    }
    if (open.length > 0) db.writes.push({ client, table: "sports_equipment_assignments", op: "update", values: { returned_at: "2027-01-01" } });
    return { data: { found: found.length, returned: open.length }, error: null };
  }

  // create_task() and change_task(), as migration 362 defines them: the task and its people are saved together or not at all.
  function saveTask(args: { p_task?: Row; p_task_id?: string; p_changes?: Row; p_people?: Row[] | null }, creating: boolean) {
    if (db.failOn.has(creating ? "rpc.create_task" : "rpc.change_task") || db.failOn.has("task_assignees.insert")) return { data: null, error: { message: "db failure" } };
    const tasks = (db.tables.tasks ??= []);
    if (creating && tasks.some((t) => t.id === args.p_task!.id)) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
    const kept = creating ? null : tasks.find((t) => t.id === args.p_task_id && !(client === "user" && [...(db.hidden ?? []), ...(db.readOnly ?? [])].includes("tasks")));
    if (!creating && !kept) return { data: null, error: { code: "P0001", message: "This task can't be changed. It may have been removed." } };
    const task: Row = kept ?? { id: `new-${(nextId += 1)}`, ...args.p_task };
    if (kept) Object.assign(kept, args.p_changes); else tasks.push(task);
    db.writes.push({ client, table: "tasks", op: creating ? "insert" : "update", values: creating ? task : args.p_changes! });
    if (args.p_people) {
      db.tables.task_assignees = [...(db.tables.task_assignees ?? []).filter((a) => a.task_id !== task.id), ...args.p_people.map((p) => ({ task_id: task.id, ...p }))];
      db.writes.push({ client, table: "task_assignees", op: "insert", values: args.p_people });
    }
    return { data: { ...task }, error: null };
  }

  // has_permission(), as migration 101 defines it: the caller's role in
  // the org plus their seats (`db.seats`), skipping removed, invited and
  // suspended members.
  async function rpc(fn: string, args: { p_org_id?: string; p_permission?: string; p_item_id?: string; p_charges?: Row[]; p_task?: Row; p_task_id?: string; p_changes?: Row; p_people?: Row[] | null }) {
    if (fn === "create_task" || fn === "change_task") return saveTask(args, fn === "create_task");
    if (fn === "post_housing_rent") return postRent(args);
    if (fn === "return_team_equipment") return returnEquipment(args);
    if (fn !== "has_permission") return { data: null, error: { message: `unknown function ${fn}` } };
    if (db.failOn.has("rpc.has_permission")) return { data: null, error: { message: "db failure" } };
    const member = (db.tables.org_members ?? []).find((m) =>
      m.org_id === args.p_org_id && m.user_id === db.userId
      && !["removed", "pending_invite", "suspended"].includes(String(m.status)));
    const role = member ? (String(member.role) as RoleName) : null;
    const permission = args.p_permission as Permission;
    return { data: role ? can(role, permission) || (db.seats ?? []).includes(permission) : false, error: null };
  }

  return { from, rpc, auth: { getUser: async () => ({ data: { user: db.userId ? { id: db.userId } : null } }) } };
}
