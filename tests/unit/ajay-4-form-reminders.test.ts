import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const mock = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, sent: [] as Row[], seen: new Set<string>() }));

// Filters are applied for real; the once-a-day rule stands in for the database's.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from(table: string) {
      const tests: Array<(row: Row) => boolean> = [];
      const add = (test: (row: Row) => boolean) => { tests.push(test); return query; };
      const query = {
        select: () => query, order: () => query, update: () => query, insert: () => query,
        eq: (column: string, value: unknown) => column.includes(".") ? query : add((row) => row[column] === value),
        in: (column: string, values: unknown[]) => add((row) => values.includes(row[column])),
        not: (column: string) => add((row) => row[column] != null),
        is: (column: string) => add((row) => row[column] == null),
        range: async () => ({ data: (mock.tables[table] ?? []).filter((row) => tests.every((test) => test(row))), error: null }),
        single: async () => ({ data: { id: "run" }, error: null }),
        then: (done: (value: { data: null; error: null }) => unknown) => Promise.resolve({ data: null, error: null }).then(done),
      };
      return query;
    },
    async rpc(name: string, args: Row) {
      if (name !== "create_scheduled_job_notification") return { data: false, error: null };
      const key = [args.p_job, args.p_occurrence, args.p_org_id, args.p_user_id].join("|");
      if (mock.seen.has(key)) return { data: false, error: null };
      mock.seen.add(key);
      mock.sent.push(args);
      return { data: true, error: null };
    },
  }),
}));
vi.mock("@/lib/push-notifications", () => ({ dispatchPushForNotification: vi.fn() }));

import { GET } from "@/app/api/cron/forms-due/route";
import { formRemindersOn, remindsToday } from "@/lib/cron-form-reminders";

const form = (id: string, due: string | null, fields: Row = {}): Row =>
  ({ id, org_id: "org-1", title: id, is_required: true, due_date: due, created_at: "2026-12-01T18:00:00Z", ...fields });

/** Runs the job at noon UTC on each day and returns the days that sent something, with the text. */
async function run(from: string, days: number) {
  const out: Array<[string, unknown]> = [];
  for (let i = 0; i < days; i += 1) {
    vi.setSystemTime(new Date(Date.parse(`${from}T12:00:00Z`) + i * 86_400_000));
    const before = mock.sent.length;
    const res = await GET(new Request("http://localhost/api/cron/forms-due", { headers: { Authorization: "Bearer test-cron" } }));
    expect(res.status).toBe(200);
    for (const row of mock.sent.slice(before)) out.push([new Date().toISOString().slice(0, 10), row.p_body]);
  }
  return out;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CRON_SECRET", "test-cron");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:54321");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-placeholder");
  mock.sent.length = 0;
  mock.seen.clear();
  mock.tables = {
    organizations: [{ id: "org-1", timezone: "America/New_York", settings: {} }],
    member_profiles: [{ id: "m1", org_id: "org-1", user_id: "u1", membership_status: "active" }],
    forms: [form("Waiver", "2026-12-20")],
    form_responses: [],
  };
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("required form reminders", () => {
  it("reminds a week before, the day before and on the day, then stops", async () => {
    expect(await run("2026-12-01", 60)).toEqual([
      ["2026-12-13", "Please complete: Waiver"], ["2026-12-19", "Please complete: Waiver"], ["2026-12-20", "Please complete: Waiver"],
    ]);
  });

  it("never reminds about a form that is already past due", async () => {
    mock.tables.forms = [form("Old", "2026-11-01")];
    expect(await run("2026-12-01", 30)).toEqual([]);
  });

  it("reminds twice about a form with no due date", async () => {
    mock.tables.forms = [form("Survey", null)];
    expect((await run("2026-12-01", 60)).map(([day]) => day)).toEqual(["2026-12-04", "2026-12-11"]);
  });

  it("sends one notice for several forms, and none for a finished one", async () => {
    mock.tables.forms = [form("Waiver", "2026-12-20"), form("Dietary", "2026-12-14"), form("Done", "2026-12-20")];
    mock.tables.form_responses = [{ form_id: "Done", member_id: "m1" }];
    expect(await run("2026-12-13", 1)).toEqual([["2026-12-13", "Please complete: Waiver, Dietary"]]);
  });

  it("sends nothing more when the job runs twice in a day", async () => {
    expect(await run("2026-12-13", 1)).toHaveLength(1);
    expect(await run("2026-12-13", 1)).toHaveLength(0);
  });

  it("stays quiet for a chapter that switched reminders off", async () => {
    mock.tables.organizations[0].settings = { form_reminders: false };
    expect(await run("2026-12-01", 30)).toEqual([]);
  });

  it("uses the chapter's calendar day", () => {
    expect(remindsToday({ dueDate: "2027-01-01", createdDay: null }, "2026-12-25")).toBe(true);
    expect(remindsToday({ dueDate: "2027-03-01", createdDay: null }, "2027-02-28")).toBe(true);
    expect(remindsToday({ dueDate: null, createdDay: null }, "2027-02-28")).toBe(false);
    expect([undefined, null, {}, { form_reminders: true }].every(formRemindersOn)).toBe(true);
  });
});
