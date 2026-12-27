import { beforeEach, describe, expect, it, vi } from "vitest";
import { approvalText, asksSafety, EVENT_TYPES, isEventType, missingSafetyAnswer, NO_ANSWERS, safetyTier } from "@/lib/event-safety";

const ORG = "11111111-1111-4111-8111-111111111111";
const KEY = "22222222-2222-4222-8222-222222222222";

const state = {
  allowed: true as boolean | null,
  platform: { fast_events: true } as Record<string, boolean>,
  chapter: { platform_modules: { fast_events: true } } as Record<string, unknown>,
  members: [] as Array<{ user_id: string; role: string }>,
  existing: null as Record<string, unknown> | null,
  inserted: [] as Record<string, unknown>[],
  delivered: 1,
  /** Alerts the dedupe record says were already sent (a retry). */
  alreadySent: 0,
  /** Weekly copies the first try already made. */
  copies: [] as Record<string, unknown>[],
  /** The weekly copies can't be read. */
  copiesFail: false,
  /** Claiming an event to finish its setup fails. */
  claimFails: false,
  /** The platform's switches can't be read. */
  platformFails: false,
  /** Alerts recorded as really sent (message_deliveries rows marked sent). */
  sentRows: [] as Array<{ id: string }>,
};
const told: Array<{ to: { userIds: string[] }; dedupeKey: string }> = [];
const blueprint = vi.fn(async (..._args: unknown[]) => null);

vi.mock("@/lib/event-hub", () => ({ applyEventBlueprint: (...args: unknown[]) => blueprint(...args) }));
vi.mock("@/lib/org-time-zone", () => ({ loadOrgTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/notifications", () => ({
  notify: async (input: (typeof told)[number]) => {
    told.push(input);
    return { sent: { in_app: state.delivered, push: 0, email: 0, sms: 0 }, skipped: state.alreadySent, failed: 0, recipients: input.to.userIds.length };
  },
}));

/** Holds risky events as a draft, the way the database trigger does (migration 083). */
function save(row: Record<string, unknown>) {
  const held = Boolean(row.alcohol || row.off_campus || Number(row.expected_attendance ?? 0) > 100 || ["high", "critical"].includes(String(row.risk_level)));
  return { id: "made-by-db", ...row, status: held ? "draft" : "upcoming", awaiting_risk_approval: held };
}
function table(name: string) {
  let result: { data: unknown; error: unknown } = { data: null, error: null };
  let seriesRead = false;
  let claim: { data: unknown; error: unknown } | null = null;
  let changes: Record<string, unknown> | null = null;
  const query = {
    insert(row: Record<string, unknown> | Record<string, unknown>[]) {
      if (name !== "events") return query;
      const rows = Array.isArray(row) ? row : [row];
      if (state.existing && rows[0].id === state.existing.id) result = { data: null, error: { code: "23505", message: "duplicate" } };
      else {
        state.inserted.push(...rows);
        result = { data: Array.isArray(row) ? rows.map(save) : save(row), error: null };
      }
      return query;
    },
    update: (values: Record<string, unknown>) => { changes = values; result = { data: null, error: null }; return query; },
    /** The claim: one step, like the database's conditional update, so only one caller gets the row. */
    lt: (column: string, value: string) => {
      const row = state.existing;
      if (state.claimFails) { claim = { data: null, error: { code: "57014", message: "canceling statement" } }; return query; }
      const free = Boolean(row) && new Date(String(row![column])).getTime() < new Date(value).getTime();
      if (free) state.existing = { ...row, ...changes };
      claim = { data: free ? state.existing : null, error: null };
      return query;
    },
    select: () => query,
    eq: () => query,
    in: () => query,
    neq: () => { seriesRead = name === "events"; return query; },
    limit: () => query,
    single: async () => result,
    maybeSingle: async () => {
      if (name === "platform_settings") return state.platformFails ? { data: null, error: { code: "57014" } } : { data: { value: state.platform }, error: null };
      if (name === "organizations") return { data: { type: "fraternity", settings: state.chapter }, error: null };
      return claim ?? { data: state.existing, error: null };
    },
    then: (done: (value: unknown) => unknown) => Promise.resolve(
      name === "org_members" ? { data: state.members, error: null }
      : name === "message_deliveries" ? { data: state.sentRows, error: null }
      : seriesRead ? (state.copiesFail ? { data: null, error: { code: "57014", message: "canceling statement" } } : { data: state.copies, error: null })
      : result,
    ).then(done),
  };
  return query;
}
const client = {
  auth: { getUser: async () => ({ data: { user: { id: "social" } } }) },
  rpc: async () => (state.allowed === null ? { data: null, error: { code: "x" } } : { data: state.allowed, error: null }),
  from: table,
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client, createServiceClient: async () => client }));

import { POST } from "@/app/api/events/route";

const party = { type: "mixer", alcohol: true, offCampus: false, expectedAttendance: 80 };
const MINUTE_AGO = new Date(Date.now() - 60_000).toISOString();
/** The event as the first try saved it, matching what publish() sends. */
function savedParty(over: Record<string, unknown> = {}) {
  return {
    id: KEY, org_id: ORG, created_by: "social", title: "Mixer", type: "mixer", starts_at: "2027-01-09T02:00:00+00:00", ends_at: null,
    alcohol: true, off_campus: false, expected_attendance: 80, status: "draft", awaiting_risk_approval: true, created_at: MINUTE_AGO, updated_at: MINUTE_AGO, ...over,
  };
}
async function publish(body: Record<string, unknown> = {}) {
  const res = await POST(new Request("http://localhost/api/events", {
    method: "POST",
    body: JSON.stringify({ flow: "fast", orgId: ORG, clientKey: KEY, title: "Mixer", startsAt: "2027-01-09T02:00:00Z", ...party, ...body }),
  }));
  return { status: res.status, body: await res.json() };
}

beforeEach(() => {
  Object.assign(state, {
    allowed: true, platform: { fast_events: true }, chapter: { platform_modules: { fast_events: true } },
    members: [{ user_id: "pres", role: "president" }, { user_id: "own", role: "owner" }, { user_id: "adv", role: "advisor" }],
    existing: null, inserted: [], delivered: 1, alreadySent: 0, copies: [], copiesFail: false, claimFails: false, platformFails: false, sentRows: [],
  });
  told.length = 0;
  blueprint.mockClear();
});

describe("co-hosts, from either form", () => {
  const PHI = "77777777-7777-4777-8777-777777777777";
  it.each([["the fast page", {}], ["the full form", { flow: undefined }]])("%s refuses them with shared events off, and saves the event without them", async (_form, form) => {
    const refused = await publish({ ...form, coHostOrgIds: [PHI] });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toContain("Co-hosts aren't turned on");
    expect(state.inserted).toEqual([]);
    expect((await publish(form)).status).toBe(201);
    expect("co_host_org_ids" in state.inserted[0]).toBe(false);
  });
});

describe("co-hosts when the platform's switches can't be read", () => {
  it("are refused even for a chapter with shared events on, while the event can still be saved without them", async () => {
    state.chapter = { platform_modules: { fast_events: true, interchapter: true } };
    state.platformFails = true;
    const refused = await publish({ flow: undefined, coHostOrgIds: ["77777777-7777-4777-8777-777777777777"] });
    expect(refused.status).toBe(503);
    expect(state.inserted).toEqual([]);
    expect((await publish({ flow: undefined })).status).toBe(201);
  });
});

describe("the safety questions", () => {
  it("are asked for parties and unknown events, not for a chapter meeting", () => {
    for (const type of ["mixer", "date_party", "formal", "tailgate", "brotherhood", "sisterhood", "other"]) expect(asksSafety(type)).toBe(true);
    for (const type of ["chapter_meeting", "philanthropy", "practice"]) expect(asksSafety(type)).toBe(false);
  });
  it("use only kinds of event the database has", () => {
    expect(EVENT_TYPES).toHaveLength(24);
    for (const type of ["social", "party", "", "MIXER"]) {
      expect(isEventType(type)).toBe(false);
      expect(asksSafety(type)).toBe(false);
    }
  });
  it("name the first one still to answer", () => {
    expect(missingSafetyAnswer("mixer", NO_ANSWERS)).toContain("alcohol");
    expect(missingSafetyAnswer("mixer", { ...NO_ANSWERS, alcohol: false })).toContain("campus");
    expect(missingSafetyAnswer("mixer", { alcohol: false, offCampus: false, people: null })).toContain("people");
    expect(missingSafetyAnswer("mixer", { alcohol: false, offCampus: false, people: 0 })).toContain("people");
    expect(missingSafetyAnswer("mixer", { alcohol: false, offCampus: false, people: 40 })).toBeNull();
  });
  it("decide the level: any one of the three is enough to need approval", () => {
    const calm = { alcohol: false, offCampus: false, people: 100 };
    expect(safetyTier("mixer", calm)).toBe("low");
    expect(safetyTier("mixer", { ...calm, alcohol: true })).toBe("high");
    expect(safetyTier("mixer", { ...calm, offCampus: true })).toBe("high");
    expect(safetyTier("mixer", { ...calm, people: 101 })).toBe("high");
    expect(safetyTier("retreat", NO_ANSWERS)).toBe("high");
  });
  it("say who has it", () => {
    expect(approvalText("president")).toBe("Sent to your president for approval");
    expect(approvalText("nobody")).not.toContain("Sent");
    expect(approvalText("you")).toBe("Waiting for your approval");
    expect(approvalText("you_and_advisor")).toBe("Waiting for your approval, and sent to your advisor");
  });
});

describe("publishing a fast event", () => {
  it("holds a party with alcohol, makes its checklist and tells the president and the advisor", async () => {
    const { status, body } = await publish();
    expect(status).toBe(201);
    expect(body).toMatchObject({ id: KEY, status: "draft", heldForApproval: true, approval: "president" });
    expect(state.inserted[0]).toMatchObject({ risk_level: "high" });
    expect(blueprint).toHaveBeenCalledTimes(1);
    expect(told.map((t) => t.to.userIds)).toEqual([["pres"], ["adv"]]);
  });
  it.each([["alcohol"], ["offCampus"], ["expectedAttendance"]])("refuses a party that leaves out %s", async (field) => {
    expect((await publish({ [field]: null })).status).toBe(400);
    expect((await publish({ [field]: undefined })).status).toBe(400);
    expect(state.inserted).toEqual([]);
  });
  it("ignores a level sent by hand", async () => {
    await publish({ riskLevel: "low" });
    expect(state.inserted[0]).toMatchObject({ risk_level: "high" });
    state.inserted = [];
    await publish({ alcohol: false, riskLevel: "critical" });
    expect(state.inserted[0]).toMatchObject({ risk_level: "low" });
  });
  it("publishes a chapter meeting straight away and tells nobody", async () => {
    const { body } = await publish({ type: "chapter_meeting", alcohol: undefined, offCampus: undefined, expectedAttendance: undefined });
    expect(body).toMatchObject({ status: "upcoming", heldForApproval: false });
    expect(told).toEqual([]);
  });
  it("still holds a chapter meeting that says it has alcohol", async () => {
    expect((await publish({ type: "chapter_meeting" })).body.heldForApproval).toBe(true);
  });
  it("never claims it was sent when nobody was told", async () => {
    state.delivered = 0;
    expect((await publish()).body.approval).toBe("nobody");
    state.members = [];
    expect((await publish()).body.approval).toBe("nobody");
    state.members = [{ user_id: "social", role: "president" }];
    expect((await publish()).body.approval).toBe("you");
    state.delivered = 1;
    state.members = [{ user_id: "own", role: "owner" }];
    expect((await publish()).body.approval).toBe("owner");
  });
  it("a repeated tap gives back the same event and makes nothing twice", async () => {
    state.existing = savedParty();
    state.alreadySent = 1;
    state.delivered = 0;
    state.sentRows = [{ id: "d1" }];
    const { status, body } = await publish();
    expect(status).toBe(200);
    expect(body).toMatchObject({ id: KEY, heldForApproval: true, approval: "president" });
    expect(state.inserted).toEqual([]);
    // Setup that skips what is already there runs again, with the same alert key.
    expect(blueprint).toHaveBeenCalledTimes(1);
    expect(told.map((t) => t.dedupeKey)).toEqual([`event-approval:${KEY}`, `event-approval:${KEY}`]);
  });
  it("never claims an alert went out when the earlier try only recorded it", async () => {
    state.existing = savedParty();
    state.alreadySent = 1;
    state.delivered = 0;
    state.sentRows = [];
    expect((await publish()).body.approval).toBe("nobody");
  });
  it("finishes setup the first try didn't get to", async () => {
    // The first try saved the event, then stopped before the checklist and alerts.
    state.existing = savedParty();
    const { status, body } = await publish();
    expect(status).toBe(200);
    expect(blueprint).toHaveBeenCalledTimes(1);
    expect(told.map((t) => t.to.userIds)).toEqual([["pres"], ["adv"]]);
    expect(body.approval).toBe("president");
  });
  it("leaves setup to a first try that may still be running", async () => {
    state.existing = savedParty({ created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    const { status, body } = await publish();
    expect(status).toBe(202);
    expect(body).toMatchObject({ id: KEY, heldForApproval: true, series: null, setupPending: true });
    expect(body.retryAfterMs).toBeGreaterThan(0);
    expect(blueprint).not.toHaveBeenCalled();
    expect(told).toEqual([]);
  });
  it("saves the trimmed name and still knows a repeated tap", async () => {
    await publish({ title: "  Mixer  " });
    expect(state.inserted[0]).toMatchObject({ title: "Mixer" });
    state.inserted = [];
    state.existing = savedParty();
    expect((await publish({ title: "  Mixer  " })).status).toBe(200);
  });
  it("refuses the same key with other details", async () => {
    state.existing = savedParty();
    for (const changed of [{ startsAt: "2027-01-10T02:00:00Z" }, { alcohol: false }, { expectedAttendance: 120 }, { title: "Other" }]) {
      expect((await publish(changed)).status).toBe(409);
    }
    expect(blueprint).not.toHaveBeenCalled();
    expect(state.inserted).toEqual([]);
  });
  it("lets one of several late retries at the same moment finish the setup", async () => {
    state.existing = savedParty({ type: "chapter_meeting", alcohol: false, status: "upcoming", awaiting_risk_approval: false });
    const weekly = { type: "chapter_meeting", alcohol: false, repeatWeeks: 3 };
    const answers = await Promise.all([publish(weekly), publish(weekly), publish(weekly)]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 202, 202]);
    expect(state.inserted).toHaveLength(2);
    expect(blueprint).toHaveBeenCalledTimes(3);
    for (const { status, body } of answers) {
      if (status === 202) expect(body).toMatchObject({ id: KEY, setupPending: true, retryAfterMs: 30_000 });
    }
    // Straight afterwards it still isn't done a second time.
    expect((await publish(weekly)).status).toBe(202);
    expect(state.inserted).toHaveLength(2);
  });
  it("adds no weekly copies when it can't read which ones exist", async () => {
    state.existing = savedParty({ type: "chapter_meeting", alcohol: false, status: "upcoming", awaiting_risk_approval: false });
    state.copiesFail = true;
    const { status, body } = await publish({ type: "chapter_meeting", alcohol: false, repeatWeeks: 3 });
    expect(status).toBe(200);
    expect(body.series).toEqual({ weeks: 3, created: 1, failed: 2 });
    expect(state.inserted).toEqual([]);
  });
  it("finishes nothing when the event can't be claimed", async () => {
    state.existing = savedParty();
    state.claimFails = true;
    const { status, body } = await publish();
    expect([status, body.error]).toEqual([500, "Your event is saved, but we couldn't finish setting it up. Try again."]);
    expect(blueprint).not.toHaveBeenCalled();
    expect(told).toEqual([]);
  });
  it("makes only the weekly copies the first try didn't", async () => {
    state.existing = savedParty({ type: "chapter_meeting", title: "Mixer", alcohol: false, expected_attendance: 80, status: "upcoming", awaiting_risk_approval: false });
    state.copies = [{ id: "week-2", series_id: KEY, starts_at: "2027-01-16T02:00:00+00:00", status: "upcoming", awaiting_risk_approval: false }];
    const { body } = await publish({ type: "chapter_meeting", alcohol: false, repeatWeeks: 3 });
    expect(state.inserted.map((r) => r.starts_at)).toEqual(["2027-01-23T02:00:00.000Z"]);
    expect(body.series).toMatchObject({ weeks: 3, created: 3, failed: 0 });
  });
  it.each([[100, false], [101, true]])("with %i people and nothing else, holding is %s", async (people, held) => {
    const { body } = await publish({ alcohol: false, offCampus: false, expectedAttendance: people });
    expect(body.heldForApproval).toBe(held);
    expect(state.inserted[0]).toMatchObject({ risk_level: held ? "high" : "low", expected_attendance: people });
    expect(told).toHaveLength(held ? 2 : 0);
  });
  it("still tells the advisor when the president makes the event", async () => {
    state.members = [{ user_id: "social", role: "president" }, { user_id: "adv", role: "advisor" }];
    const { body } = await publish();
    expect(body.approval).toBe("you_and_advisor");
    expect(told.map((t) => t.to.userIds)).toEqual([["adv"]]);
  });
  it("tells the other president, not the one who made it", async () => {
    state.members = [{ user_id: "social", role: "president" }, { user_id: "pres2", role: "president" }];
    const { body } = await publish();
    expect(body.approval).toBe("you");
    expect(told.map((t) => t.to.userIds)).toEqual([["pres2"]]);
  });
  it("tells the president when the advisor makes the event, and not the advisor", async () => {
    state.members = [{ user_id: "pres", role: "president" }, { user_id: "social", role: "advisor" }];
    const { body } = await publish();
    expect(body.approval).toBe("president");
    expect(told.map((t) => t.to.userIds)).toEqual([["pres"]]);
  });
  it("lets an owner with no president approve their own event, and tells the advisor", async () => {
    state.members = [{ user_id: "social", role: "owner" }, { user_id: "adv", role: "advisor" }];
    expect((await publish()).body.approval).toBe("you_and_advisor");
  });
  it("refuses a kind of event the database doesn't have, and saves nothing", async () => {
    for (const type of ["social", "party"]) {
      const { status, body } = await publish({ type });
      expect(status).toBe(400);
      expect(body.error).toBe("That kind of event can't be saved yet. Pick another kind.");
    }
    state.platform = {};
    expect((await publish({ flow: undefined, clientKey: undefined, type: "party" })).status).toBe(400);
    expect(state.inserted).toEqual([]);
  });
  it("gives each week of a series its own id", async () => {
    const { body } = await publish({ type: "chapter_meeting", alcohol: false, repeatWeeks: 3 });
    expect(body.series).toMatchObject({ created: 3, failed: 0 });
    expect(state.inserted.map((r) => r.id)).toEqual([KEY, undefined, undefined]);
    expect("id" in state.inserted[1]).toBe(false);
  });
  it("needs the switch on for the platform and for this chapter", async () => {
    state.chapter = {};
    expect((await publish()).status).toBe(403);
    state.chapter = { platform_modules: { fast_events: true } };
    state.platform = { fast_events: false };
    expect((await publish()).status).toBe(403);
    expect(state.inserted).toEqual([]);
  });
  it("refuses people who can't manage events, and when that can't be checked", async () => {
    state.allowed = false;
    expect((await publish()).status).toBe(403);
    state.allowed = null;
    expect((await publish()).status).toBe(503);
    expect(state.inserted).toEqual([]);
  });
  it("refuses a missing name, a bad date and an end before the start", async () => {
    for (const bad of [{ title: " " }, { startsAt: "soon" }, { endsAt: "2027-01-09T01:00:00Z" }, { clientKey: "x" }]) expect((await publish(bad)).status).toBe(400);
  });
  it("leaves the full form as it was, with the switch off", async () => {
    state.platform = {};
    const { status } = await publish({ flow: undefined, clientKey: undefined, riskLevel: "medium", alcohol: false });
    expect(status).toBe(201);
    expect(state.inserted[0]).toMatchObject({ risk_level: "medium" });
    expect("id" in state.inserted[0]).toBe(false);
  });
});
