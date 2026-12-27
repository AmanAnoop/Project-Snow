import { beforeEach, describe, expect, it, vi } from "vitest";

const sms = vi.hoisted(() => ({ sent: [] as Array<{ to: string; body: string; opts: Record<string, unknown> }>, status: "queued", breaks: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/twilio", () => ({ sendSms: async (to: string, body: string, opts: Record<string, unknown>) => { if (sms.breaks) throw new Error("down +15550100010"); sms.sent.push({ to, body, opts }); return { sid: "", status: sms.status }; } }));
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
