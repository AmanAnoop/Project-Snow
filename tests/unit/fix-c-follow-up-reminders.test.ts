import { describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient } from "./02-fake-db";

const sent = vi.hoisted(() => [] as Array<{ occurrence: string; userId: string; orgId: string; title: string; type: string; link: string }>);
vi.mock("@/lib/cron-auth", async (original) => ({
  ...(await original<typeof import("@/lib/cron-auth")>()),
  notifyOnce: async (_s: unknown, _job: string, occurrence: string, notice: Record<string, string>) => {
    sent.push({ occurrence, ...notice } as (typeof sent)[number]);
    return true;
  },
}));
import { sendFollowUpReminders } from "@/lib/recruitment-follow-ups";

const NOW = new Date("2026-12-27T15:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const lead = (id: string, more: Record<string, unknown> = {}) =>
  ({ id, org_id: "o1", full_name: `Recruit ${id}`, stage: "met", archived_at: null, created_at: daysAgo(30), stage_changed_at: daysAgo(10), ...more });
const member = (user_id: string, role: string, status = "active", org_id = "o1") => ({ id: user_id, org_id, user_id, role, status });

async function run(tables: Record<string, Record<string, unknown>[]>, now = NOW) {
  sent.length = 0;
  const db = createFakeDb();
  db.tables = {
    pnm_leads: [], activity_events: [], pnm_relationships: [], member_profiles: [{ id: "mp1", org_id: "o1", user_id: "assigned" }],
    org_members: [member("assigned", "general_member"), member("chair", "recruitment_chair"), member("boss", "president")],
    ...tables,
  };
  await sendFollowUpReminders(paged(fakeClient(db, "service")) as never, now);
  return sent.map((s) => `${s.userId}:${s.title}`);
}
/** The stand-in has no paging; every table here fits on the first page. */
function paged(client: ReturnType<typeof fakeClient>) {
  return { ...client, from: (table: string) => Object.assign(client.from(table), { range: function (this: unknown) { return this; } }) };
}
const owner = (pnm_id: string, member_id = "mp1") => ({ id: `r-${pnm_id}`, org_id: "o1", pnm_id, member_id, is_follow_up_owner: true });

describe("follow-up reminders", () => {
  it("go to the member assigned to the recruit", async () => {
    expect(await run({ pnm_leads: [lead("a")], pnm_relationships: [owner("a")] })).toEqual(["assigned:Follow up with Recruit a"]);
  });

  it("go to the recruitment chair when nobody is assigned", async () => {
    expect(await run({ pnm_leads: [lead("a")] })).toEqual(["chair:Follow up with Recruit a"]);
  });

  it.each(["suspended", "removed", "pending_invite"])("go to the chair when the assigned member is %s", async (status) => {
    expect(await run({
      pnm_leads: [lead("a")], pnm_relationships: [owner("a")],
      org_members: [member("assigned", "general_member", status), member("chair", "recruitment_chair")],
    })).toEqual(["chair:Follow up with Recruit a"]);
  });

  it("go to the president when there is no chair", async () => {
    expect(await run({ pnm_leads: [lead("a")], org_members: [member("boss", "president"), member("x", "general_member")] })).toEqual(["boss:Follow up with Recruit a"]);
  });

  it("never reach another chapter", async () => {
    expect(await run({ pnm_leads: [lead("a")], org_members: [member("other", "recruitment_chair", "active", "o2")] })).toEqual([]);
  });

  it("wait a week after anything happens, and stop once the recruit has a bid or an outcome", async () => {
    expect(await run({
      pnm_leads: [lead("new", { created_at: daysAgo(2), stage_changed_at: null }), lead("touched"), lead("bid", { stage: "bid_extended" }), lead("gone", { stage: "dropped" })],
      activity_events: [{ id: "e1", org_id: "o1", entity_type: "pnm", entity_id: "touched", created_at: daysAgo(3) }],
    })).toEqual([]);
  });

  it("repeat once for each further quiet week, not every day", async () => {
    await run({ pnm_leads: [lead("a")] });
    const first = sent[0].occurrence;
    await run({ pnm_leads: [lead("a", { stage_changed_at: daysAgo(11) })] });
    const nextDay = sent[0].occurrence;
    await run({ pnm_leads: [lead("a", { stage_changed_at: daysAgo(14) })] });
    expect(nextDay.split(":")[1]).toBe(first.split(":")[1]);
    expect(sent[0].occurrence.split(":")[1]).toBe("2");
  });

  it("count the week from the latest thing on the timeline", async () => {
    // Stage change on day 0, something on the timeline on day 6, the job daily after that.
    const start = Date.parse("2026-11-01T15:00:00Z");
    const day = (n: number) => new Date(start + n * 86_400_000);
    const on = async (n: number) => {
      await run({
        pnm_leads: [lead("a", { created_at: day(-1).toISOString(), stage_changed_at: day(0).toISOString() })],
        activity_events: [{ id: "e1", org_id: "o1", entity_type: "pnm", entity_id: "a", created_at: day(6).toISOString() }],
      }, day(n));
      return sent[0]?.occurrence ?? null;
    };
    expect(await on(12)).toBeNull();
    const first = await on(13);
    expect(first).toContain(":1:");
    expect(await on(14)).toBe(first);
    expect(await on(19)).toBe(first);
    expect(await on(20)).toContain(":2:");
  });

  it("leave out recruits archived at closeout", async () => {
    expect(await run({ pnm_leads: [lead("a", { archived_at: daysAgo(1) }), lead("b", { archived_at: null })] })).toEqual(["chair:Follow up with Recruit b"]);
  });
});
