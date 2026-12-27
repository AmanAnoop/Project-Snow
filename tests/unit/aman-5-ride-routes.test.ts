import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { checkRouteAccess, ORG, signInAs, type RouteAccess } from "./02-route-access";
import type { RoleName } from "@/lib/permissions";

// Who gets which ride is decided by the database (aman_5_safe_rides.test.sql). Here: what is asked, what is answered, and that no secret or address slips out.
let db: FakeDb;
let answers: Record<string, unknown>;
let errors: Record<string, { code: string; message: string }>;
let asked: Array<{ fn: string; args: Record<string, unknown> }>;
const minutes = vi.hoisted(() => ({ away: null as number | null }));
vi.mock("@/lib/rate-limit", async (real) => ({ ...(await real<object>()), limitRequest: async () => null, limitKey: async () => null, limitSpent: async () => null }));
vi.mock("@/lib/platform-secrets", () => ({ ensurePlatformSecretsLoaded: async () => {}, getPlatformSecretSync: () => undefined }));
vi.mock("@/lib/rides/matrix", () => ({ loadRideDurations: async () => (minutes.away === null ? [] : [[0, minutes.away], [minutes.away, 0]]) }));
vi.mock("@/lib/supabase/server", () => {
  const client = (kind: "user" | "service") => {
    const base = fakeClient(db, kind);
    return { ...base, rpc: (fn: string, args: Record<string, string>) => {
      if (!fn.startsWith("ride_")) return base.rpc(fn, args);
      asked.push({ fn, args });
      const answer = Promise.resolve({ data: errors[fn] ? null : answers[fn] ?? null, error: errors[fn] ?? null });
      return Object.assign(answer, { maybeSingle: () => answer });
    } };
  };
  return { createClient: async () => client("user"), createServiceClient: async () => client("service") };
});
import { POST as askRide } from "@/app/api/rides/public/request/route";
import { POST as openRide } from "@/app/api/rides/public/open/route";
import { POST as groupTotals } from "@/app/api/rides/public/group/route";
import { POST as outsideDrive } from "@/app/api/rides/public/drive/route";
import { POST as rideStatus } from "@/app/api/rides/public/status/route";
import { POST as actRide } from "@/app/api/rides/public/act/route";
import { GET as board, PATCH as lastCall, PUT as openNight } from "@/app/api/rides/events/[eventId]/route";
import { DELETE as linkOff, POST as makeLink } from "@/app/api/rides/events/[eventId]/links/route";
import { POST as carMap } from "@/app/api/rides/events/[eventId]/cars/route";
import { POST as setDriver } from "@/app/api/rides/events/[eventId]/drivers/route";
import { POST as setRequest } from "@/app/api/rides/events/[eventId]/requests/route";
import { POST as officerPlaces } from "@/app/api/rides/events/[eventId]/places/route";
import { GET as summary } from "@/app/api/rides/events/[eventId]/summary/route";
import { POST as drive } from "@/app/api/rides/events/[eventId]/drive/route";
import { GET as readSettings, PATCH as saveSettings } from "@/app/api/rides/settings/route";
import { GET as nights } from "@/app/api/rides/route";
import { metadata } from "@/app/ride/layout";
import { codeForEvent, hashRideSecret, tokenForLink } from "@/lib/rides/tokens";

const EVENT = "22222222-2222-4222-8222-222222222222";
const LINK = "33333333-3333-4333-8333-333333333333";
const TOKEN = "t".repeat(43), RIDE = "r".repeat(43);
const ctx = { params: Promise.resolve({ eventId: EVENT }) };
const send = (body: object, method = "POST") => new Request("https://t.test/api/rides/x", { method, body: JSON.stringify(body) });
const ask = { token: TOKEN, ride: RIDE, name: "Sam", phone: "(555) 010-0010", groupSize: 2, address: "200 Main St", lat: 30.67, lng: -96.37 };
const reset = () => {
  db = createFakeDb();
  db.tables.events = [{ id: EVENT, org_id: ORG }];
  db.tables.platform_settings = [{ key: "feature_flags", value: { safe_rides: true } }];
  asked = []; errors = {}; minutes.away = null;
  answers = { ride_open: { event_id: EVENT, link_id: LINK, org_id: ORG, event_title: "Formal", pickup_address: "1 Row", pickup_lat: 30.6, pickup_lng: -96.3, officer_phone: "+15550100001", last_call: false, most_seats: 4 },
    ride_dispatch_input: { settings: {} }, ride_request: "id", ride_board: null };
  return db;
};
beforeEach(() => { vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key"); vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.test"); vi.spyOn(console, "error").mockImplementation(() => {}); reset(); db.userId = null; });

describe("asking for a ride, signed out", () => {
  it("goes from a link to a confirmed request, with only hashes of the secrets", async () => {
    expect((await askRide(send(ask))).status).toBe(201);
    const last = asked.find((a) => a.fn === "ride_request")!;
    expect(last).toEqual({ fn: "ride_request", args: { p_event_id: EVENT, p_link_id: LINK, p_user_id: null, p_token_hash: hashRideSecret(RIDE), p_name: "Sam", p_phone: "+15550100010", p_for_someone_else: false, p_group_size: 2, p_address: "200 Main St", p_lat: 30.67, p_lng: -96.37 } });
    expect(JSON.stringify(asked)).not.toMatch(/t{43}|r{43}/);
  });
  it("never looks at dues, standing, a guest list or a suspension", async () => {
    db.userId = "u1";
    signInAs(db, "general_member", "suspended");
    const read: string[] = [];
    db.tables = new Proxy(db.tables, { get: (t, k) => { read.push(String(k)); return t[String(k)]; } });
    expect((await askRide(send({ ...ask, token: undefined, eventId: EVENT }))).status).toBe(201);
    expect(read).toEqual([]);
  });
  it("takes an address without a point, and asks no map about it", async () => {
    const { lat: _lat, lng: _lng, ...typed } = ask;
    expect((await askRide(send(typed))).status).toBe(201);
    expect(asked.find((a) => a.fn === "ride_request")!.args).toMatchObject({ p_lat: null, p_lng: null });
  });
  it("says at once when it is too far, by the map or without one", async () => {
    minutes.away = 40;
    const res = await askRide(send(ask));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ tooFar: true, officerPhone: "+15550100001", error: expect.stringContaining("about 40 minutes away") });
    minutes.away = null;
    expect((await askRide(send({ ...ask, lat: 31.6 }))).status).toBe(422);
    // Six miles away with the map down: a guess is no reason to refuse.
    expect((await askRide(send(ask))).status).toBe(201);
    answers.ride_dispatch_input = { settings: { maxDestinationMinutes: 120 } };
    minutes.away = 40;
    expect((await askRide(send(ask))).status).toBe(201);
    expect(asked.filter((a) => a.fn === "ride_request")).toHaveLength(2);
  });
  it.each([["a phone without an area code", { phone: "010-0010" }], ["no name", { name: " " }], ["13 people", { groupSize: 13 }], ["half a point", { lat: undefined }], ["a weak key", { ride: "short" }], ["two ways in", { code: "ABC234" }]])("refuses %s", async (_what, over) => {
    expect((await askRide(send({ ...ask, ...over }))).status).toBe(400);
    expect(asked.some((a) => a.fn === "ride_request")).toBe(false);
  });
  it("takes a friend without a phone, and only a friend", async () => {
    expect((await askRide(send({ ...ask, phone: "", forSomeoneElse: true }))).status).toBe(201);
    expect(asked.find((a) => a.fn === "ride_request")!.args).toMatchObject({ p_phone: null, p_for_someone_else: true });
    expect((await askRide(send({ ...ask, phone: "" }))).status).toBe(400);
  });
  it("an edited try under the same key is told about the first ride, not confirmed", async () => {
    errors.ride_request = { code: "RD409", message: "You already asked for a ride. Keep it, or cancel it to change it." };
    const res = await askRide(send(ask));
    expect([res.status, await res.json()]).toEqual([409, { error: errors.ride_request.message, already: true }]);
  });
  it("passes on the database's own words", async () => {
    errors.ride_request = { code: "P0001", message: "There is already a ride open for this number. Open it on the phone that asked, or ask an officer." };
    expect((await (await askRide(send(ask))).json()).error).toBe(errors.ride_request.message);
  });
  it("opening a link asks for nothing, and says last call as the chapter set it", async () => {
    answers.ride_last_call_now = true;
    const res = await openRide(send({ token: TOKEN }));
    expect([res.status, (await res.json()).lastCall]).toEqual([200, true]);
    expect(asked.map((a) => a.fn)).toEqual(["ride_open", "ride_last_call_now"]);
  });
  it("a chat's preview says nothing about the event", () => {
    expect(JSON.stringify(metadata)).not.toMatch(/Formal|Row|\d{3}/);
    expect(metadata).toMatchObject({ robots: { index: false }, referrer: "no-referrer" });
  });
});

describe("a rider's status", () => {
  it("holds their own wait, never the line", async () => {
    answers.ride_status = { request_id: "q", event_id: EVENT, org_id: ORG, event_title: "Formal", status: "waiting", name: "Sam", group_size: 1, requested_at: "x", arrived_at: null, pickup_address: "1 Row", officer_phone: null, last_call: false, driver: null, stops_before: null,
      line: { riders_ahead: 17, cars: [{ seats: 4, back_at: null }] } };
    const res = await rideStatus(send({ ride: RIDE }));
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ status: "waiting", waitMinutes: 100 });
    expect(text).not.toMatch(/17|ahead|line/);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
  it("goes by the chapter's own numbers", async () => {
    answers.ride_status = { event_id: EVENT, status: "arrived", name: "Sam", group_size: 1, event_title: "Formal", pickup_address: "1 Row", arrived_at: null, officer_phone: null, last_call: false, driver: null, stops_before: 0, line: null };
    answers.ride_event_settings = { noShowMinutes: 9 };
    expect((await (await rideStatus(send({ ride: RIDE }))).json()).carWaitsMinutes).toBe(9);
    answers.ride_event_settings = { noShowMinutes: 900 };
    expect((await (await rideStatus(send({ ride: RIDE }))).json()).carWaitsMinutes).toBe(5);
  });
  it("says how far their own car is, and never where", async () => {
    answers.ride_status = { event_id: EVENT, status: "assigned", name: "Sam", group_size: 1, event_title: "Formal", pickup_address: "1 Row", arrived_at: null, officer_phone: null, last_call: false, driver: { name: "Dee", car: "Civic", phone: null, back_at: null }, stops_before: 0, line: null };
    answers.ride_car_place = { lat: 30.65, lng: -96.35, seen_at: "2027-01-10T05:00:00Z", pickup_lat: 30.6, pickup_lng: -96.3, coming: true };
    const text = await (await rideStatus(send({ ride: RIDE }))).text();
    expect(JSON.parse(text).car).toEqual({ seenAt: "2027-01-10T05:00:00Z", minutesAway: expect.any(Number) });
    expect(text).not.toMatch(/30\.65|96\.35/);
    errors.ride_car_place = { code: "XX000", message: "down" };
    expect((await (await rideStatus(send({ ride: RIDE }))).json())).toMatchObject({ status: "assigned", car: null });
  });
  it("a wrong key finds nothing, to look at or to change", async () => {
    expect((await rideStatus(send({ ride: RIDE }))).status).toBe(404);
    expect((await actRide(send({ ride: RIDE, action: "cancel" }))).status).toBe(404);
  });
});

const officers: RoleName[] = ["owner", "president", "vice_president", "social_chair", "risk_manager", "captain", "safety_officer"];
const on = { settings: { platform_modules: { safe_rides: true } } };
const night = { address: "1 Row", lat: 30.6, lng: -96.3 };
const routes: RouteAccess[] = [
  { name: "see the night", roles: officers, seats: ["manage_rides"], call: () => board(new Request("https://t.test/api"), ctx) },
  { name: "turn rides on", roles: officers, seats: ["manage_rides"], call: () => openNight(send(night, "PUT"), ctx) },
  { name: "make a link", roles: officers, seats: ["manage_rides"], call: () => makeLink(send({ id: LINK, label: "Theta" }), ctx) },
  { name: "turn a link off", roles: officers, seats: ["manage_rides"], call: () => linkOff(send({ id: LINK }, "DELETE"), ctx) },
  { name: "see every car", roles: officers, seats: ["manage_rides"], call: () => carMap(send({}), ctx) },
  { name: "read the ride settings", roles: officers, seats: ["manage_rides"], call: () => readSettings(new Request(`https://t.test/api?orgId=${ORG}`)) },
  { name: "change the ride settings", roles: officers, seats: ["manage_rides"], call: () => saveSettings(send({ orgId: ORG, changes: { noShowMinutes: 7 } }, "PATCH")) },
  { name: "make the last call", roles: officers, seats: ["manage_rides"], call: () => lastCall(send({ lastCall: true }, "PATCH"), ctx) },
  { name: "approve a driver", roles: officers, seats: ["manage_rides"], call: () => setDriver(send({ driverId: LINK, action: "approve" }), ctx) },
  { name: "move someone to the front", roles: officers, seats: ["manage_rides"], call: () => setRequest(send({ requestId: LINK, action: "front", reason: "Feels unsafe" }), ctx) },
  { name: "look up the pickup point", roles: officers, seats: ["manage_rides"], call: () => officerPlaces(send({ q: "" }), ctx) },
];
describe.each(routes)("$name", (route) => {
  checkRouteAccess(route, reset, on);
  it("is off without the chapter's switch", async () => {
    db.userId = "u1";
    signInAs(db, "president", "active", ORG, { settings: {} });
    expect((await route.call()).status).toBe(403);
    expect(asked).toEqual([]);
  });
});

describe("driving", () => {
  const base = { event_id: EVENT, driver_id: LINK, first_name: "Dee" };
  beforeEach(() => { db.userId = "u1"; signInAs(db, "general_member", "active", ORG, on); });
  const call = async (body: object) => { const res = await drive(send(body), ctx); return { status: res.status, body: await res.json() }; };
  it("any member can offer to drive, with a phone we can call", async () => {
    const offer = { action: "sign_up", firstName: "Dee", phone: "(555) 010-0020", car: "Blue Civic", seats: 4, confirmed: true };
    expect((await call(offer)).status).toBe(200);
    expect(asked[0]).toEqual({ fn: "ride_driver_sign_up", args: { p_event_id: EVENT, p_first_name: "Dee", p_phone: "+15550100020", p_car: "Blue Civic", p_seats: 4, p_confirmed: true } });
    expect((await call({ ...offer, phone: "5" })).status).toBe(400);
    expect((await call({ ...offer, confirmed: false })).status).toBe(400);
  });
  it("someone who isn't a driver gets an empty screen, and nothing is sent out", async () => {
    expect(await call({ action: "view" })).toEqual({ status: 200, body: { drive: null } });
    expect(asked.map((a) => a.fn)).toEqual(["ride_driver_view"]);
  });
  it("after the last stop the car is expected back, and gets its next riders", async () => {
    const views = [{ ...base, stage: "driving", stops_left: 1, stop: { id: LINK, name: "Sam", group_size: 1, address: "200 Main St", lat: 30.65, lng: -96.35 } }, { ...base, stage: "waiting" }, { ...base, stage: "waiting" }];
    Object.defineProperty(answers, "ride_driver_view", { get: () => views.shift(), configurable: true });
    answers.ride_driver_step = EVENT;
    answers.ride_dispatch_input = { pickup: { lat: 30.6, lng: -96.3 }, settings: {}, waiting: [], cars: [], ends_at: new Date().toISOString(), last_call_at: null };
    expect((await call({ action: "dropped_off", requestId: LINK })).body.drive.stage).toBe("waiting");
    const back = asked.find((a) => a.fn === "ride_set_back")!.args;
    expect(back.p_driver_id).toBe(LINK);
    expect(Date.parse(String(back.p_back_at))).toBeGreaterThan(Date.now() + 60_000);
    const order = asked.map((a) => a.fn);
    expect(order.lastIndexOf("ride_dispatch_input")).toBeGreaterThan(order.indexOf("ride_set_back"));
  });
  it.each([["a step without a rider", { action: "picked_up" }], ["a made-up step", { action: "teleport" }]])("refuses %s", async (_what, body) => {
    expect((await call(body)).status).toBe(400);
    expect(asked).toEqual([]);
  });
  it("is off without the chapter's switch, and for a suspended member", async () => {
    for (const [status, settings] of [["active", { settings: {} }], ["suspended", on]] as const) {
      reset(); db.userId = "u1"; signInAs(db, "general_member", status, ORG, settings);
      expect((await call({ action: "view" })).status).toBe(403);
      expect(asked).toEqual([]);
    }
  });
});

describe("signed out, with a link", () => {
  it("a group's contact gets the totals, or nothing", async () => {
    expect((await groupTotals(send({ token: TOKEN }))).status).toBe(404);
    answers.ride_group_totals = { waiting: 2, on_the_way: 1, home: 0 };
    expect(await (await groupTotals(send({ token: TOKEN }))).json()).toEqual({ waiting: 2, on_the_way: 1, home: 0 });
    expect(asked[0].args).toEqual({ p_link_hash: hashRideSecret(TOKEN) });
  });
  it("an outside driver offers with the link, and is known by hashes only", async () => {
    const res = await outsideDrive(send({ driver: RIDE, link: TOKEN, action: "sign_up", firstName: "Oz", phone: "(555) 010-0021", car: "Van", seats: 6, confirmed: true }));
    expect(res.status).toBe(200);
    expect(asked[0]).toEqual({ fn: "ride_driver_join", args: { p_link_hash: hashRideSecret(TOKEN), p_token_hash: hashRideSecret(RIDE), p_first_name: "Oz", p_phone: "+15550100021", p_car: "Van", p_seats: 6, p_confirmed: true } });
    expect(JSON.stringify(asked)).not.toMatch(/t{43}|r{43}/);
    asked = [];
    await outsideDrive(send({ driver: RIDE, link: TOKEN, action: "on" }));
    expect(asked[0]).toEqual({ fn: "ride_driver_duty", args: { p_event_id: null, p_token_hash: hashRideSecret(RIDE), p_action: "on" } });
  });
  it.each([["no key", { link: TOKEN, action: "view" }], ["a weak key", { driver: "x", link: TOKEN, action: "view" }], ["someone else's event", { driver: RIDE, link: TOKEN, action: "teleport", eventId: EVENT }]])("refuses %s", async (_what, body) => {
    expect((await outsideDrive(send(body))).status).toBe(400);
    expect(asked).toEqual([]);
  });
});

describe("an event's summary", () => {
  const get = async () => { const res = await summary(new Request("https://t.test/api"), ctx); return [res.status, await res.json()]; };
  it("is for active members, with the switch on", async () => {
    db.userId = "u1"; signInAs(db, "general_member", "active", ORG, on);
    answers.ride_summary = { on: true, drivers: 1, arranged: true, manage: false };
    expect(await get()).toEqual([200, answers.ride_summary]);
    for (const [status, settings] of [["active", { settings: {} }], ["suspended", on]] as const) {
      reset(); db.userId = "u1"; signInAs(db, "general_member", status, ORG, settings);
      expect((await get())[0]).toBe(403);
    }
  });
});

describe("tonight's list", () => {
  const list = async () => (await (await nights(new Request(`https://t.test/api/rides?orgId=${ORG}`))).json()).events.map((e: { title: string; on: boolean }) => [e.title, e.on]);
  const setUp = (role: RoleName) => {
    db.userId = "u1"; signInAs(db, role, "active", ORG, on);
    db.tables.events = [{ id: EVENT, org_id: ORG, title: "Formal", status: "published", starts_at: new Date().toISOString() }, { id: LINK, org_id: ORG, title: "Meeting", status: "published", starts_at: new Date().toISOString() }, { id: "x", org_id: ORG, title: "Called off", status: "cancelled", starts_at: new Date().toISOString() }];
    answers.ride_events_on = [{ event_id: EVENT, is_open: true, driving: false }];
  };
  it("shows an officer every event, so rides can be turned on", async () => { setUp("risk_manager"); expect(await list()).toEqual([["Formal", true], ["Meeting", false]]); });
  it("shows a member only the ones that have rides", async () => { setUp("general_member"); expect(await list()).toEqual([["Formal", true]]); });
});

it.each([[{ noShowMinutes: 0 }], [{ seats: 4 }], [{ noShowMinutes: "7" }]])("refuses the setting %o", async (changes) => {
  db.userId = "u1"; signInAs(db, "risk_manager", "active", ORG, on);
  expect((await saveSettings(send({ orgId: ORG, changes }, "PATCH"))).status).toBe(400);
  expect(asked).toEqual([]);
});

describe("an officer's links", () => {
  beforeEach(() => { db.userId = "u1"; signInAs(db, "risk_manager", "active", ORG, on); });
  it("keep the secret after the #, where no server log or preview sees it", async () => {
    const res = await makeLink(send({ id: LINK, label: "Theta", riderLimit: 20 }), ctx);
    const { url } = await res.json();
    expect(url).toBe(`https://app.test/ride#${tokenForLink(LINK)}`);
    expect(asked[0].args).toMatchObject({ p_kind: "rider", p_rider_limit: 20, p_token_hash: hashRideSecret(tokenForLink(LINK)) });
    expect(JSON.stringify(asked)).not.toContain(tokenForLink(LINK));
  });
  it("lead a group's contact and outside drivers to their own pages", async () => {
    const link = async (body: object) => { const res = await makeLink(send({ id: LINK, label: "Theta", ...body }), ctx); return [res.status, (await res.json()).url]; };
    expect(await link({ kind: "driver" })).toEqual([201, `https://app.test/ride/driver#${tokenForLink(LINK)}`]);
    expect(await link({ kind: "group", countsLinkId: EVENT })).toEqual([201, `https://app.test/ride/group#${tokenForLink(LINK)}`]);
    expect((await link({ kind: "group" }))[0]).toBe(400);
  });
  it("are shown again without being stored, and hashes never leave the server", async () => {
    const mine = { id: LINK, kind: "rider", label: "Theta", token_hash: hashRideSecret(tokenForLink(LINK)) };
    answers.ride_board = { code_version: 2, code_hash: hashRideSecret(codeForEvent(EVENT, 2)), links: [mine, { ...mine, id: EVENT, token_hash: "0".repeat(64) }] };
    const text = await (await board(new Request("https://t.test/api"), ctx)).text();
    expect(JSON.parse(text).rides).toMatchObject({ code: codeForEvent(EVENT, 2), links: [{ url: `https://app.test/ride#${tokenForLink(LINK)}` }, { url: null }] });
    expect(text).not.toMatch(/hash/);
  });
  it("a code someone else has tonight is skipped", async () => {
    errors.ride_open_event = { code: "23505", message: "duplicate" };
    expect((await openNight(send(night, "PUT"), ctx)).status).toBe(503);
    expect(asked.filter((a) => a.fn === "ride_open_event").map((a) => a.args.p_code_version)).toEqual([1, 2, 3, 4, 5]);
  });
  it("saving the place again keeps the code, and a new one is only made when asked", async () => {
    answers.ride_board = { code_version: 3, code_hash: "x", links: [] };
    await openNight(send(night, "PUT"), ctx);
    await openNight(send({ ...night, newCode: true }, "PUT"), ctx);
    expect(asked.filter((a) => a.fn === "ride_open_event").map((a) => a.args.p_code_version)).toEqual([3, 4]);
  });
});

it("no ride code writes an address, a phone or a key to a log", () => {
  for (const file of ["open", "places", "picture", "officer", "tokens", "matrix", "driver", "driver-view", "rider-view"]) expect(readFileSync(`lib/rides/${file}.ts`, "utf8")).not.toMatch(/console\.|logError/);
});
