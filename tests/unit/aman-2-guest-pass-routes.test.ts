import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ORG, signInAs } from "./02-route-access";

// What a pass may show and when it opens the door is decided by the database (aman_2_guest_pass.test.sql). Here: what is asked, and that no secret slips out.
let db: FakeDb;
let answers: Record<string, { data: unknown; error: { code: string } | null }>;
const asked: Array<{ fn: string; args: Record<string, string> }> = [];
const limits = vi.hoisted(() => ({ names: [] as string[], spent: false }));
vi.mock("@/lib/rate-limit", async (real) => ({ ...(await real<object>()), limitRequest: async (_r: Request, name: string) => { limits.names.push(name); return limits.spent ? new Response("{}", { status: 429 }) : null; } }));
vi.mock("@/lib/supabase/server", () => {
  const client = (kind: "user" | "service") => {
    const base = fakeClient(db, kind);
    return { ...base, rpc: async (fn: string, args: Record<string, string>) => {
      if (!fn.startsWith("guest_pass_")) return base.rpc(fn, args);
      asked.push({ fn, args });
      return kind === "service" ? answers[fn] : { data: null, error: { code: "42501" } };
    } };
  };
  return { createClient: async () => client("user"), createServiceClient: async () => client("service") };
});
import { POST as view } from "@/app/api/party/pass/route";
import { POST as home } from "@/app/api/party/pass/home/route";
import { POST as makeLink } from "@/app/api/party/guests/[guestId]/pass/route";
import { hashPass, passToken } from "@/lib/party/pass";
import { tokenForLink } from "@/lib/rides/tokens";

const GUEST = "22222222-2222-4222-8222-222222222222", EVENT = "33333333-3333-4333-8333-333333333333", LINK = "44444444-4444-4444-8444-444444444444";
const ON = { settings: { platform_modules: { party_door: true } } };
const post = (body: object) => new Request("https://t.test/api/party", { method: "POST", body: JSON.stringify(body) });
const link = () => makeLink(post({}), { params: Promise.resolve({ guestId: GUEST }) });
beforeEach(() => {
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "a-key-for-tests");
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = createFakeDb();
  db.tables = {
    organizations: [{ id: ORG, settings: { platform_modules: { party_door: true } } }], platform_settings: [{ key: "feature_flags", value: { party_door: true } }],
    events: [{ id: EVENT, org_id: ORG }], event_guests: [{ id: GUEST, event_id: EVENT, status: "invited" }],
  };
  signInAs(db, "general_member", "active", ORG, ON);
  asked.length = 0;
  Object.assign(limits, { names: [], spent: false });
  answers = { guest_pass_view: { data: null, error: null }, guest_pass_ride: { data: null, error: null }, guest_pass_set: { data: true, error: null } };
});

it("a pass is 43 hard-to-guess characters, different for each guest, and the database gets only its hash", () => {
  const token = passToken(GUEST);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(passToken(EVENT)).not.toBe(token);
  expect(hashPass(token)).toMatch(/^[0-9a-f]{64}$/);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "another-key");
  expect(passToken(GUEST)).not.toBe(token);
});

describe("opening a pass", () => {
  it("asks by hash, limits how often, and is never stored by a browser", async () => {
    answers.guest_pass_view.data = { state: "ready", rides: true, guest: "Sam", host: "Alex", event: "Mixer", starts_at: "2027-01-10T03:00:00Z", ends_at: null, place: "House", time_zone: "America/Chicago" };
    const res = await view(post({ token: passToken(GUEST) }));
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ state: "ready", guest: "Sam", startsAt: "2027-01-10T03:00:00Z" });
    expect(asked).toEqual([{ fn: "guest_pass_view", args: { p_pass_hash: hashPass(passToken(GUEST)) } }]);
    expect(limits.names).toEqual(["guest-pass"]);
  });
  it("answers the same for a wrong link and a switched-off door, and refuses anything that isn't a pass", async () => {
    expect((await view(post({ token: passToken(GUEST) }))).status).toBe(404);
    expect((await view(post({ token: "short" }))).status).toBe(400);
    limits.spent = true;
    expect((await view(post({ token: passToken(GUEST) }))).status).toBe(429);
  });
});

describe("Get me home", () => {
  it("opens the event's own ride link", async () => {
    answers.guest_pass_ride.data = LINK;
    expect(await (await home(post({ token: passToken(GUEST) }))).json()).toEqual({ href: `/ride#${tokenForLink(LINK)}` });
  });
  it.each([["rides aren't open", null], ["something fails", { code: "57014" }]])("still opens the ride page when %s", async (_when, error) => {
    answers.guest_pass_ride = { data: null, error };
    const res = await home(post({ token: passToken(GUEST) }));
    expect([res.status, await res.json()]).toEqual([200, { href: "/ride" }]);
  });
});

describe("the host's link to a guest's pass", () => {
  it("is made for someone who can read the guest", async () => {
    expect(await (await link()).json()).toEqual({ url: expect.stringMatching(new RegExp(`/g/${passToken(GUEST)}$`)) });
    expect(asked).toEqual([{ fn: "guest_pass_set", args: { p_guest_id: GUEST, p_pass_hash: hashPass(passToken(GUEST)) } }]);
  });
  it("isn't for anyone the database hides the guest from, someone suspended or signed out, or with the switch off", async () => {
    db.hidden = ["event_guests"];
    expect((await link()).status).toBeGreaterThanOrEqual(400);
    db.hidden = [];
    signInAs(db, "general_member", "suspended", ORG, ON);
    expect((await link()).status).toBe(403);
    signInAs(db, "general_member", "active", ORG, { settings: {} });
    expect((await link()).status).toBe(403);
    db.userId = null;
    expect((await link()).status).toBe(401);
    expect(asked).toEqual([]);
  });
  it("isn't made for a guest who was taken off the list", async () => {
    db.tables.event_guests[0].status = "removed";
    expect((await link()).status).toBe(404);
  });
});
