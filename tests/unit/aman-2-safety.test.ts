import { beforeEach, describe, expect, it, vi } from "vitest";
import { approvalText, asksSafety, missingSafetyAnswer, NO_ANSWERS, safetyTier } from "@/lib/event-safety";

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
};
const told: Array<{ to: { userIds: string[] }; dedupeKey: string }> = [];
const blueprint = vi.fn(async (..._args: unknown[]) => null);

vi.mock("@/lib/event-hub", () => ({ applyEventBlueprint: (...args: unknown[]) => blueprint(...args) }));
vi.mock("@/lib/org-time-zone", () => ({ loadOrgTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/notifications", () => ({
  notify: async (input: (typeof told)[number]) => { told.push(input); return { sent: { in_app: state.delivered, push: 0, email: 0, sms: 0 } }; },
}));

/** Holds risky events as a draft, the way the database trigger does (migration 083). */
function save(row: Record<string, unknown>) {
  const held = Boolean(row.alcohol || row.off_campus || Number(row.expected_attendance ?? 0) > 100 || ["high", "critical"].includes(String(row.risk_level)));
  return { id: "made-by-db", ...row, status: held ? "draft" : "upcoming", awaiting_risk_approval: held };
}
function table(name: string) {
  let result: { data: unknown; error: unknown } = { data: null, error: null };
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
    update: () => { result = { data: null, error: null }; return query; },
    select: () => query,
    eq: () => query,
    in: () => query,
    single: async () => result,
    maybeSingle: async () => {
      if (name === "platform_settings") return { data: { value: state.platform }, error: null };
      if (name === "organizations") return { data: { settings: state.chapter }, error: null };
      return { data: state.existing, error: null };
    },
    then: (done: (value: unknown) => unknown) => Promise.resolve(name === "org_members" ? { data: state.members, error: null } : result).then(done),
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
    existing: null, inserted: [], delivered: 1,
  });
  told.length = 0;
  blueprint.mockClear();
});

describe("the safety questions", () => {
  it("are asked for parties and unknown events, not for a chapter meeting", () => {
    for (const type of ["mixer", "date_party", "formal", "tailgate", "social", "other"]) expect(asksSafety(type)).toBe(true);
    for (const type of ["chapter_meeting", "philanthropy", "practice"]) expect(asksSafety(type)).toBe(false);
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
  it("a repeated tap gives back the same event and makes nothing", async () => {
    state.existing = { id: KEY, status: "draft", awaiting_risk_approval: true };
    const { status, body } = await publish();
    expect(status).toBe(200);
    expect(body).toMatchObject({ id: KEY, heldForApproval: true });
    expect(state.inserted).toEqual([]);
    expect(blueprint).not.toHaveBeenCalled();
    expect(told).toEqual([]);
  });
  it("never hands over an event someone else made", async () => {
    state.existing = { id: KEY };
    const hide = vi.spyOn(state, "existing", "get").mockReturnValueOnce({ id: KEY }).mockReturnValueOnce({ id: KEY }).mockReturnValue(null);
    expect((await publish()).status).toBe(409);
    hide.mockRestore();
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
