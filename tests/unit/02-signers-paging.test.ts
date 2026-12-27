import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown> & { id: string };
const ORG = "11111111-1111-4111-8111-111111111111";
const CHAPTER_FORM = "22222222-2222-4222-8222-222222222222";
const EVENT_FORM = "33333333-3333-4333-8333-333333333333";
const EVENT = "44444444-4444-4444-8444-444444444444";
let tables: Record<string, Row[]>;
let pages: Record<string, number>;
/** Fails this table's read number `page` (1 is the first page). */
let failAt: { table: string; page: number } | null;
const notified = vi.hoisted(() => [] as string[]);
/** People whose reminder can't be delivered. */
const unreachable = vi.hoisted(() => new Set<string>());

/** Like the hosted project: at most 1,000 rows for each query, whatever is asked, and no error about the rest. */
const client = {
  auth: { getUser: async () => ({ data: { user: { id: "officer" } } }) },
  rpc: async () => ({ data: true, error: null }),
  from(table: string) {
    const tests: Array<(row: Row) => boolean> = [];
    let most = 1000;
    const where = (test: (row: Row) => boolean) => { tests.push(test); return query; };
    const run = () => {
      pages[table] = (pages[table] ?? 0) + 1;
      if (failAt?.table === table && failAt.page === pages[table]) return { data: null, error: { code: "57014", message: "canceling statement" } };
      const rows = (tables[table] ?? []).filter((row) => tests.every((t) => t(row))).sort((a, b) => (a.id < b.id ? -1 : 1));
      return { data: rows.slice(0, most), error: null, count: rows.length };
    };
    const query = {
      select: () => query,
      insert: () => query,
      eq: (c: string, v: unknown) => where((r) => r[c] === v),
      in: (c: string, v: unknown[]) => where((r) => v.includes(r[c])),
      not: (c: string) => where((r) => r[c] != null),
      is: (c: string) => where((r) => r[c] == null),
      gt: (c: string, v: string) => where((r) => String(r[c]) > v),
      order: () => query,
      limit: (n: number) => { most = Math.min(1000, n); return query; },
      maybeSingle: async () => { const { data, error } = run(); return { data: data?.[0] ?? null, error }; },
      then: (done: (r: unknown) => unknown) => Promise.resolve(run()).then(done),
    };
    return query;
  },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client, createServiceClient: async () => client }));
vi.mock("@/lib/org-time-zone", () => ({ loadOrgTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/notifications", () => ({
  createNotification: async (_client: unknown, n: { userId: string }) => {
    if (unreachable.has(n.userId)) return { error: { message: "not delivered" } };
    notified.push(n.userId);
    return { error: null };
  },
}));
vi.mock("@/lib/activity", () => ({ logActivity: async () => {} }));
import * as signers from "@/app/api/forms/[formId]/signers/route";
import { GET as signerCounts } from "@/app/api/forms/signers/route";
import { GET as answers } from "@/app/api/forms/responses/route";
import { POST as remindAll } from "@/app/api/forms/remind/route";

const id = (kind: string, n: number) => `${kind}-${String(n).padStart(5, "0")}`;
const get = (more = "") => new Request(`https://t.test/api/forms?org_id=${ORG}${more}`);
const post = () => new Request("https://t.test/api/forms", { method: "POST", body: JSON.stringify({ orgId: ORG }) });
const params = (formId: string) => ({ params: Promise.resolve({ formId }) });

/** 1,202 members. Everyone has signed both forms and is going, except the last member, who has signed neither. */
const MEMBERS = 1202;
const LAST = MEMBERS - 1;
beforeEach(() => {
  pages = {};
  failAt = null;
  notified.length = 0;
  unreachable.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const everyone = Array.from({ length: MEMBERS }, (_, n) => n);
  const signed = everyone.slice(0, LAST);
  tables = {
    org_members: [{ id: "om", org_id: ORG, user_id: "officer", role: "president", status: "active" }],
    forms: [
      { id: CHAPTER_FORM, org_id: ORG, title: "Waiver", fields: [], is_required: true, event_id: null, due_date: null },
      { id: EVENT_FORM, org_id: ORG, title: "Trip", fields: [], is_required: false, event_id: EVENT, due_date: null },
    ],
    events: [{ id: EVENT, title: "Trip", starts_at: "2027-01-01T00:00:00Z" }],
    member_profiles: everyone.map((n) => ({ id: id("m", n), org_id: ORG, user_id: id("u", n), full_name: `Person ${id("", n)}`, membership_status: "active" })),
    form_responses: [
      ...signed.map((n) => ({ id: id("a", n), form_id: CHAPTER_FORM, member_id: id("m", n), responses: {}, submitted_at: "2026-12-01" })),
      ...signed.map((n) => ({ id: id("b", n), form_id: EVENT_FORM, member_id: id("m", n), responses: {}, submitted_at: "2026-12-01" })),
    ],
    event_rsvps: everyone.map((n) => ({ id: id("r", n), event_id: EVENT, member_id: id("m", n), status: "going" })),
  };
});

describe.each([["chapter", CHAPTER_FORM], ["event", EVENT_FORM]])("the signers of a form for the %s", (_audience, form) => {
  it("include people past the first page, and only the last member is missing", async () => {
    const report = await (await signers.GET(get(), params(form))).json();
    expect(report.signed).toHaveLength(LAST);
    expect(report.signed.map((s: { memberId: string }) => s.memberId)).toContain(id("m", 1150));
    expect(report.notSigned.map((s: { memberId: string }) => s.memberId)).toEqual([id("m", LAST)]);
  });

  it("only the last member is reminded", async () => {
    expect((await signers.POST(post(), params(form))).status).toBe(200);
    expect(notified).toEqual([id("u", LAST)]);
  });
});

it("the counts for every form cover every page", async () => {
  const { forms } = await (await signerCounts(get())).json();
  expect(forms[CHAPTER_FORM]).toMatchObject({ signed: LAST, notSigned: 1 });
  expect(forms[EVENT_FORM]).toMatchObject({ signed: LAST, notSigned: 1 });
});

it("the response counts, list and file cover every page", async () => {
  expect(await (await answers(get())).json()).toEqual({ counts: { [CHAPTER_FORM]: LAST, [EVENT_FORM]: LAST }, total: 2 * LAST });
  expect((await (await answers(get(`&form_id=${CHAPTER_FORM}`))).json()).responses).toHaveLength(LAST);
  const file = await answers(get(`&form_id=${CHAPTER_FORM}&export=csv`));
  expect(file.status).toBe(200);
  expect((await file.text()).split("\r\n")).toHaveLength(1 + LAST);
});

it("someone who was asked to sign the new version counts as not signed", async () => {
  tables.form_responses.find((r) => r.id === id("a", 1150))!.superseded_at = "2026-12-20T00:00:00Z";
  const report = await (await signers.GET(get(), params(CHAPTER_FORM))).json();
  expect(report.notSigned.map((s: { memberId: string }) => s.memberId)).toEqual([id("m", 1150), id("m", LAST)]);
  expect((await (await signerCounts(get())).json()).forms[CHAPTER_FORM]).toMatchObject({ signed: LAST - 1, notSigned: 2 });
  expect((await remindAll(post())).status).toBe(200);
  expect(notified).toEqual([id("u", 1150), id("u", LAST)]);
});

it("the reminder for all required forms goes only to the last member", async () => {
  expect((await remindAll(post())).status).toBe(200);
  expect(notified).toEqual([id("u", LAST)]);
});

describe("a read that fails is an error, never a shorter list", () => {
  const lists = { member_profiles: 2, form_responses: 2, event_rsvps: 2, forms: 1, events: 1 };
  it.each(Object.entries(lists))("signers: %s, page %i", async (table, page) => {
    failAt = { table, page };
    expect((await signers.GET(get(), params(EVENT_FORM))).status).toBe(500);
    pages = {};
    expect((await signers.POST(post(), params(EVENT_FORM))).status).toBe(500);
    expect(notified).toEqual([]);
  });

  it.each([["member_profiles", 2], ["form_responses", 2], ["event_rsvps", 2], ["forms", 1]] as const)("counts for every form: %s, page %i", async (table, page) => {
    failAt = { table, page };
    expect((await signerCounts(get())).status).toBe(500);
  });

  it.each([["form_responses", 2], ["forms", 1]] as const)("responses: %s, page %i", async (table, page) => {
    for (const more of ["", `&form_id=${CHAPTER_FORM}`, `&form_id=${CHAPTER_FORM}&export=csv`]) {
      failAt = { table, page };
      pages = {};
      expect((await answers(get(more))).status, more || "counts").toBe(500);
    }
  });

  it.each([["member_profiles", 2], ["form_responses", 2], ["forms", 1]] as const)("reminder for all forms: %s, page %i", async (table, page) => {
    failAt = { table, page };
    expect((await remindAll(post())).status).toBe(500);
    expect(notified).toEqual([]);
  });
});

describe.each([
  ["all required forms", () => remindAll(post())],
  ["one form", () => signers.POST(post(), params(CHAPTER_FORM))],
])("what an officer hears after reminding for %s", (_what, remind) => {
  /** Members 0, 1 and 2 haven't signed. */
  const owe = () => { tables.form_responses = tables.form_responses.filter((r) => !["m-00000", "m-00001", "m-00002"].includes(String(r.member_id))); };
  const member = (n: number) => tables.member_profiles[n];
  beforeEach(() => {
    // The last member has signed here, so three people owe the form at most.
    tables.form_responses.push({ id: "a-last", form_id: CHAPTER_FORM, member_id: id("m", LAST), responses: {}, submitted_at: "2026-12-01" });
  });

  it("everyone is done only when nobody owes a form", async () => {
    const res = await remind();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ owing: 0, reminded: 0, failed: 0, message: "Everyone has filled in their forms." });
  });

  it("all of them were reminded", async () => {
    owe();
    expect(await (await remind()).json()).toMatchObject({ owing: 3, reminded: 3, failed: 0, message: "Reminded 3 people." });
  });

  it("some reminders didn't go out", async () => {
    owe();
    unreachable.add(id("u", 0));
    const res = await remind();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ owing: 3, reminded: 2, failed: 1, message: "Reminded 2 people. 1 person couldn't be reminded. Try again." });
  });

  it("no reminder went out", async () => {
    owe();
    for (const n of [0, 1, 2]) unreachable.add(id("u", n));
    const res = await remind();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: "No reminders were sent. 3 people couldn't be reminded. Try again.", owing: 3, reminded: 0, failed: 3 });
  });

  it("someone who owes a form has no account", async () => {
    owe();
    member(1).user_id = null;
    expect(await (await remind()).json()).toMatchObject({ owing: 3, reminded: 2, noAccount: 1, failed: 0, message: "Reminded 2 people. 1 person still owes a form but has no account yet." });
    for (const n of [0, 2]) member(n).user_id = null;
    const res = await remind();
    expect(res.status).toBe(200);
    expect((await res.json()).message).toBe("3 people still owe a form but have no account yet.");
  });
});
