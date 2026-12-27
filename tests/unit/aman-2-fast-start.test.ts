import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-4111-8111-111111111111";
const state = {
  user: { id: "social" } as { id: string } | null,
  kind: "fraternity",
  allowed: true as boolean | null,
  platform: { fast_events: true } as Record<string, boolean>,
  chapter: { platform_modules: { fast_events: true } } as Record<string, unknown>,
  events: [] as Array<Record<string, unknown>>,
  eventsError: null as null | { code: string },
};
function table(name: string) {
  const query = {
    select: () => query, eq: () => query, neq: () => query, order: () => query, limit: () => query,
    maybeSingle: async () => {
      if (name === "platform_settings") return { data: { value: state.platform }, error: null };
      if (name === "organizations") return { data: { type: state.kind, settings: state.chapter }, error: null };
      return { data: null, error: null };
    },
    then: (done: (v: unknown) => unknown) => Promise.resolve({ data: name === "events" ? state.events : null, error: name === "events" ? state.eventsError : null }).then(done),
  };
  return query;
}
const client = {
  auth: { getUser: async () => ({ data: { user: state.user } }) },
  rpc: async () => (state.allowed === null ? { data: null, error: { code: "x" } } : { data: state.allowed, error: null }),
  from: table,
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client, createServiceClient: async () => client }));

import { GET } from "@/app/api/events/fast/route";

async function read(orgId: string = ORG) {
  const res = await GET(new Request(`http://localhost/api/events/fast?org_id=${orgId}`));
  return { status: res.status, body: await res.json() };
}
const ev = (over: Record<string, unknown>) => ({ title: "Mixer", type: "mixer", location: "The house", address: null, starts_at: "2027-01-08T03:00:00Z", ends_at: null, alcohol: true, off_campus: false, expected_attendance: 80, ...over });

beforeEach(() => {
  Object.assign(state, { user: { id: "social" }, allowed: true, platform: { fast_events: true }, chapter: { platform_modules: { fast_events: true } }, events: [], eventsError: null });
});

describe("what the fast page starts from", () => {
  it("gives the usual place and the last event", async () => {
    state.events = [ev({ title: "Thursday mixer", location: "The barn" }), ev({}), ev({}), ev({ location: "" })];
    const { status, body } = await read();
    expect(status).toBe(200);
    expect(body).toEqual({
      enabled: true,
      usualPlace: "The house",
      coHosts: false,
      // Never the safety answers: each event's answers are given for that event.
      last: { title: "Thursday mixer", type: "mixer", location: "The barn" },
    });
  });

  it("skips an event of a kind the database no longer has", async () => {
    state.events = [ev({ type: "social" }), ev({ title: "Formal", type: "formal" })];
    expect((await read()).body.last.title).toBe("Formal");
  });

  it("starts empty for a chapter with no events", async () => {
    expect((await read()).body).toEqual({ enabled: true, usualPlace: null, last: null, coHosts: false });
  });

  it("offers co-hosts only to a chapter with shared events on, and stays on without them", async () => {
    const both = { platform_modules: { fast_events: true, interchapter: true } };
    state.chapter = both;
    expect((await read()).body).toMatchObject({ enabled: true, coHosts: true });
    state.kind = "club_sports";
    expect((await read()).body).toMatchObject({ enabled: true, coHosts: false });
    state.kind = "fraternity";
    state.platform = { fast_events: true, interchapter: false };
    expect((await read()).body).toMatchObject({ enabled: true, coHosts: false });
    state.platform = { fast_events: true };
    state.chapter = { platform_modules: { fast_events: true } };
    expect((await read()).body).toMatchObject({ enabled: true, coHosts: false });
  });

  it("is off with the switch off for the chapter or the platform", async () => {
    state.chapter = {};
    expect((await read()).body).toEqual({ enabled: false });
    state.chapter = { platform_modules: { fast_events: true } };
    state.platform = {};
    expect((await read()).body).toEqual({ enabled: false });
  });

  it("is off for someone who can't manage events, or when that can't be checked", async () => {
    // A plain member, a suspended officer and another chapter's officer all get "no" from has_permission.
    state.allowed = false;
    expect((await read()).body).toEqual({ enabled: false });
    state.allowed = null;
    expect((await read()).body).toEqual({ enabled: false });
  });

  it("refuses a signed-out visitor and a bad chapter id", async () => {
    expect((await read("not-a-uuid")).status).toBe(400);
    state.user = null;
    expect((await read()).status).toBe(401);
  });

  it("still opens the page when the events can't be read", async () => {
    state.eventsError = { code: "x" };
    state.events = [];
    expect((await read()).body).toEqual({ enabled: true, usualPlace: null, last: null, coHosts: false });
  });
});
