import { beforeEach, describe, expect, it, vi } from "vitest";

// What ends, and when, is decided by the database (talan_3_signature_expiry.test.sql). Here: each person is asked once, and a failure is tried again.
type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({ expired: [] as unknown[], sent: [] as Array<{ occurrence: string; notice: Record<string, unknown> }>, failFor: null as string | null, expireFails: false, renewals: [] as Record<string, unknown>[] }));
vi.mock("@/lib/cron-auth", async (real) => ({
  ...(await real<typeof import("@/lib/cron-auth")>()),
  cronJob: (_job: string, run: (service: unknown) => Promise<object>) => () => run(service()),
  notifyOnce: async (_service: unknown, _job: string, occurrence: string, notice: Record<string, unknown>) => {
    if (state.failFor === notice.userId) throw new Error("down");
    state.sent.push({ occurrence, notice });
    return true;
  },
}));
function service() {
  return {
    rpc: async (_fn: string, args: Row) => { state.expired.push(args); return { data: 0, error: state.expireFails ? { message: "x" } : null }; },
    from: (table: string) => {
      const tests: Array<(r: Row) => boolean> = [];
      let values: Row | null = null;
      const rows = () => (table === "organizations" ? [{ id: "o1", timezone: "America/Los_Angeles" }] : state.renewals).filter((r) => tests.every((t) => t(r)));
      const query = {
        select: () => query, order: () => query, range: () => query,
        eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return query; },
        is: (c: string, v: unknown) => { tests.push((r) => (r[c] ?? null) === v); return query; },
        update: (v: Row) => { values = v; return query; },
        then: (done: (r: unknown) => unknown) => { const found = rows(); if (values) found.forEach((r) => Object.assign(r, values)); return Promise.resolve({ data: found.map((r) => ({ ...r })), error: null }).then(done); },
      };
      return query;
    },
  };
}
const { GET } = await import("@/app/api/cron/expire-signatures/route");
const run = GET as unknown as () => Promise<Record<string, unknown>>;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2027-01-06T05:00:00Z") });
  Object.assign(state, { expired: [], sent: [], failFor: null, expireFails: false, renewals: [
    { id: "s1", org_id: "o1", form_id: "f1", title: "Liability", asked_at: null, member_profiles: { user_id: "u1" } },
    { id: "s2", org_id: "o1", form_id: null, title: "Medical", asked_at: null, member_profiles: { user_id: "u2" } },
    { id: "s3", org_id: "o1", form_id: "f1", title: "Liability", asked_at: null, member_profiles: { user_id: null } },
  ] });
});

describe("the signature job", () => {
  it("goes by the chapter's own day, and asks each person once with a link to the form", async () => {
    expect(await run()).toMatchObject({ asked: 2 });
    expect(state.expired).toEqual([{ p_org_id: "o1", p_today: "2027-01-05" }]);
    expect(state.sent.map((s) => [s.occurrence, s.notice.userId, s.notice.title, s.notice.link])).toEqual([
      ["s1", "u1", "Sign again: Liability", "/forms/f1/fill"], ["s2", "u2", "Sign again: Medical", "/waivers"]]);
    expect(await run()).toMatchObject({ asked: 0 });
    expect(state.sent).toHaveLength(2);
  });
  it("asks the others when one can't be reached, says it failed, and tries that one again", async () => {
    state.failFor = "u1";
    await expect(run()).rejects.toThrow("1 request to sign again");
    expect(state.sent.map((s) => s.notice.userId)).toEqual(["u2"]);
    state.failFor = null;
    expect(await run()).toMatchObject({ asked: 1 });
  });
  it("fails when signatures can't be ended", async () => {
    state.expireFails = true;
    await expect(run()).rejects.toBeTruthy();
  });
});
