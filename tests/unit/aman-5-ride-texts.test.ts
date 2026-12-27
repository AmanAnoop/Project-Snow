import { beforeEach, describe, expect, it, vi } from "vitest";

const sms = vi.hoisted(() => ({ sent: [] as Array<{ to: string; body: string; opts: Record<string, unknown> }>, status: "queued", breaks: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/twilio", () => ({ sendSms: async (to: string, body: string, opts: Record<string, unknown>) => { if (sms.breaks) throw new Error("down +15550100010"); sms.sent.push({ to, body, opts }); return { sid: "", status: sms.status }; } }));
vi.mock("@/lib/platform-secrets", () => ({ ensurePlatformSecretsLoaded: async () => {}, getPlatformSecretSync: () => undefined }));
import { dispatchRides } from "@/lib/rides/dispatch";
import { driverAction } from "@/lib/rides/driver";
import { rideTextBody, sendRideTexts, type RideText } from "@/lib/rides/texts";

const text = (over: Partial<RideText> = {}): RideText => ({ phone: "+15550100010", status: "assigned", rider_name: "Sam", for_someone_else: false, driver_name: "Dee", car: "Blue Civic", org_name: "Alpha", ...over });
const service = (data: unknown, error: unknown = null, settings: unknown = null) => ({ rpc: async (fn: string) => (fn === "ride_event_settings" ? { data: settings, error: null } : { data, error }) }) as never;
let logged: string[];
beforeEach(() => { sms.sent = []; sms.status = "queued"; sms.breaks = false; logged = []; vi.useRealTimers(); vi.spyOn(console, "error").mockImplementation((...a) => { logged.push(a.join(" ")); }); });

describe("ride texts", () => {
  it("go out at 1 AM, and don't use up the chapter's daily texts", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-10T07:00:00Z") }); // 1 AM in Chicago
    await sendRideTexts(service([text()]), "e1");
    expect(sms.sent).toEqual([{ to: "+15550100010", body: "Your ride is coming. Dee drives a Blue Civic. Be ready at the pickup point.", opts: { orgName: "Alpha" } }]);
  });
  it.each([["arrived", /is here.*waits 5 minutes/], ["no_show", /Get back in line/]] as const)("say what happened: %s", (status, words) => { expect(rideTextBody(text({ status }))).toMatch(words); });
  it("say the chapter's own waiting time", async () => {
    await sendRideTexts(service([text({ status: "arrived" })], null, { noShowMinutes: 8 }), "e1");
    expect(sms.sent[0].body).toContain("waits 8 minutes");
  });
  it("name the rider when a friend's phone asked", () => { expect(rideTextBody(text({ for_someone_else: true }))).toMatch(/^Sam's ride is coming/); });
  it.each([["texting isn't set up", () => { sms.status = "failed"; }], ["texting breaks", () => { sms.breaks = true; }]])("the ride goes on when %s, and no phone is logged", async (_what, off) => {
    off();
    await expect(sendRideTexts(service([text(), text()]), "e1")).resolves.toBeUndefined();
    expect(logged).toEqual(["[rides] texts not sent: 2"]);
  });
  it("the ride goes on when the list can't be read", async () => {
    await expect(sendRideTexts(service(null, { code: "XX000", message: "+15550100010" }), "e1")).resolves.toBeUndefined();
    expect(logged.join()).not.toMatch(/555/);
  });
});

// The whole way at 1 AM, with a stand-in for the database and for the sender: each change is told once, however the dispatch ended.
describe("a text goes out at 1 AM", () => {
  const NOW = new Date("2027-01-10T07:00:00Z");
  const night = (over: { waiting?: object[]; cars?: object[]; texts?: RideText[]; views?: object[] }) => {
    const db = { waiting: [], cars: [], texts: [] as RideText[], views: [] as object[], ...over };
    return { rpc: async (fn: string) => {
      switch (fn) {
        case "ride_dispatch_input": return { data: { pickup: { lat: 30.6, lng: -96.3 }, last_call_at: null, ends_at: new Date(NOW.getTime() + 3_600_000).toISOString(), settings: {}, waiting: db.waiting, cars: db.cars }, error: null };
        case "ride_reserve_run": db.waiting = []; db.cars = []; db.texts.push(text()); return { data: "run", error: null };
        case "ride_driver_step": return { data: "e1", error: null };
        case "ride_driver_view": return { data: db.views.length > 1 ? db.views.shift() : db.views[0] ?? null, error: null };
        case "ride_take_texts": return { data: db.texts.splice(0), error: null };
        default: return { data: null, error: null };
      }
    } } as never;
  };
  beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
  const rider = { id: "r1", lat: 30.61, lng: -96.31, group_size: 1, requested_at: new Date(NOW.getTime() - 3_600_000).toISOString(), times_passed: 0, front: false };
  const car = { driver_id: "d1", seats: 4, back_at: null };

  it("when one rider gets the only car", async () => {
    await dispatchRides(night({ waiting: [rider], cars: [car] }), "e1", { now: () => NOW.getTime(), durations: async () => [] });
    expect(sms.sent.map((s) => s.body)).toEqual([rideTextBody(text())]);
  });
  it("when the last rider of a car didn't come, and nobody else is waiting", async () => {
    const service = night({ texts: [text({ status: "no_show" })], views: [{ event_id: "e1", driver_id: "d1", stage: "waiting" }] });
    await driverAction(service, service, { eventId: "e1", tokenHash: null }, { action: "no_show", requestId: "r1" });
    expect(sms.sent.map((s) => s.body)).toEqual([rideTextBody(text({ status: "no_show" }))]);
  });
  it("when the car is there", async () => {
    const service = night({ texts: [text({ status: "arrived" })], views: [{ event_id: "e1", driver_id: "d1", stage: "boarding" }] });
    await driverAction(service, service, { eventId: "e1", tokenHash: null }, { action: "arrived" });
    expect(sms.sent.map((s) => s.body)).toEqual([rideTextBody(text({ status: "arrived" }))]);
  });
  it.each([["nobody is waiting", { cars: [car] }], ["no car is free", { waiting: [rider] }], ["the car waits for a second rider", { waiting: [{ ...rider, requested_at: NOW.toISOString() }], cars: [car] }]])("when %s, for a change that happened before", async (_what, over) => {
    await dispatchRides(night({ ...over, texts: [text({ status: "arrived" })] }), "e1", { now: () => NOW.getTime(), durations: async () => [] });
    expect(sms.sent).toHaveLength(1);
  });
});
