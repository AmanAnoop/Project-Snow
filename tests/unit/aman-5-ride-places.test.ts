import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ opened: [] as unknown[], event: null as object | null, user: null as string | null, limited: [] as string[], openFails: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/rate-limit", () => ({ clientAddress: () => "1.2.3.4", limitRequest: async (_r: Request, name: string) => { state.limited.push(name); return null; }, limitKey: async (name: string) => { state.limited.push(name); return null; }, limitSpent: async () => null }));
vi.mock("@/lib/platform-secrets", () => ({ ensurePlatformSecretsLoaded: async () => {}, getPlatformSecretSync: () => undefined }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user ? { id: state.user } : null } }) } }),
  createServiceClient: async () => ({ rpc: (fn: string, args: unknown) => ({ maybeSingle: async () => { state.opened.push({ fn, args }); return state.openFails ? { data: null, error: { message: "down" } } : { data: state.event, error: null }; } }) }),
}));
import { POST } from "@/app/api/rides/public/places/route";
import { searchRideAddresses } from "@/lib/rides/places";
import { codeForEvent, hashRideSecret, readCode, tokenForLink } from "@/lib/rides/tokens";

const TOKEN = "a".repeat(43);
const pickup = { lat: 30.6, lng: -96.3 };
const feature = (place_name: string, center: [number, number], more: object = {}) => ({ place_name, center, text: place_name.split(",")[0], place_type: ["address"], ...more });
const map = (answer: () => Response | Promise<Response>) => vi.fn(async (_url: URL | string) => answer());
beforeEach(() => { Object.assign(state, { opened: [], event: { event_id: "e1", pickup_lat: 30.6, pickup_lng: -96.3 }, user: null, limited: [], openFails: false }); vi.spyOn(console, "error").mockImplementation(() => {}); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key"); });

describe("street search", () => {
  const search = (q: string, fetchMap: ReturnType<typeof map>, token: string | null = "fake") => searchRideAddresses(q, pickup, { token, fetchMap: fetchMap as never });
  it("finds a street address near the pickup point", async () => {
    const fetchMap = map(() => Response.json({ features: [feature("200 Main St, Bryan, Texas 77801, United States", [-96.37, 30.67]), feature("200 Main St, Boston, Massachusetts 02129, United States", [-71.06, 42.37])] }));
    expect(await search("200 main", fetchMap)).toEqual({ ok: true, places: [{ label: "200 Main St", detail: "Bryan, Texas 77801", address: "200 Main St, Bryan, Texas 77801", lat: 30.67, lng: -96.37 }] });
    const url = new URL(String(fetchMap.mock.calls[0][0]));
    expect(url.pathname).toContain(encodeURIComponent("200 main"));
    expect(url.searchParams.get("proximity")).toBe("-96.3,30.6");
    expect(url.searchParams.get("types")).toContain("address");
  });
  it.each([
    ["no key", null, () => Response.json({})], ["the map is down", "fake", () => { throw new Error("timeout"); }],
    ["the map refuses", "fake", () => new Response(null, { status: 429 })], ["a strange answer", "fake", () => Response.json({ features: "x" })],
  ])("says it couldn't look, and never throws: %s", async (_what, token, answer) => {
    expect(await search("200 main", map(answer as () => Response), token)).toEqual({ ok: false, places: [] });
  });
  it("skips results without a usable point", async () => {
    expect(await search("x st", map(() => Response.json({ features: [feature("A", [Number.NaN, 1] as never), { place_name: "B" }] })))).toEqual({ ok: true, places: [] });
  });
  it("doesn't ask the map about one or two letters", async () => {
    const fetchMap = map(() => Response.json({}));
    expect(await search("20", fetchMap)).toEqual({ ok: true, places: [] });
    expect(fetchMap).not.toHaveBeenCalled();
  });
});

describe("the search route", () => {
  const send = (body: object) => POST(new Request("https://t.test/api/rides/public/places", { method: "POST", body: JSON.stringify(body) }));
  it("answers only for a link, a code or a member's event that opens, and sends their hash", async () => {
    state.event = null;
    expect((await send({ token: TOKEN, q: "200 main" })).status).toBe(404);
    expect(state.opened).toEqual([{ fn: "ride_open", args: { p_link_hash: hashRideSecret(TOKEN), p_code_hash: null, p_event_id: null, p_user_id: null } }]);
    expect(JSON.stringify(state.opened)).not.toContain(TOKEN);
  });
  it("without a map says so, so the page can take the typed address", async () => {
    const res = await send({ token: TOKEN, q: "200 main" });
    expect([res.status, await res.json()]).toEqual([200, { places: [], mapDown: true }]);
  });
  it("counts every search, and a code only when it is wrong", async () => {
    await send({ token: TOKEN, q: "200 main" });
    expect(state.limited).toEqual(["ride-places"]);
    state.limited = [];
    await send({ code: "abc234", q: "200 main" });
    expect(state.limited).toEqual(["ride-places"]);
    state.limited = [];
    state.event = null;
    expect((await send({ code: "abc234", q: "200 main" })).status).toBe(404);
    expect(state.limited).toEqual(["ride-places", "ride-code"]);
  });
  it("a member's event counts only for someone signed in", async () => {
    const eventId = "11111111-1111-4111-8111-111111111111";
    expect((await send({ eventId, q: "200 main" })).status).toBe(404);
    expect(state.opened).toEqual([]);
    state.user = "u1";
    expect((await send({ eventId, q: "200 main" })).status).toBe(200);
    expect(state.opened).toEqual([{ fn: "ride_open", args: { p_link_hash: null, p_code_hash: null, p_event_id: eventId, p_user_id: "u1" } }]);
  });
  it.each([[{ q: "x" }], [{ token: "short", q: "x" }], [{ code: "toolong1", q: "x" }], [{ token: TOKEN, q: "x".repeat(201) }]])("refuses %j", async (body) => expect((await send(body)).status).toBe(400));
  it("is an error, not a closed event, when the database is down", async () => {
    state.openFails = true;
    expect((await send({ token: TOKEN, q: "200 main" })).status).toBe(500);
  });
});

describe("links and codes", () => {
  it("are made from the server's key, long for a link and easy to read for a code", () => {
    expect(tokenForLink("l1")).toMatch(/^[\w-]{43}$/);
    expect(tokenForLink("l1")).toBe(tokenForLink("l1"));
    expect(tokenForLink("l1")).not.toBe(tokenForLink("l2"));
    const code = codeForEvent("e1", 1);
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
    expect(codeForEvent("e1", 2)).not.toBe(code);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "other");
    expect(tokenForLink("l1")).not.toBe(hashRideSecret(tokenForLink("l1")));
    expect(codeForEvent("e1", 1)).not.toBe(code);
  });
  it("read a code however it was typed", () => {
    expect(readCode(" abc-234 ")).toBe("ABC234");
    expect(readCode("ABC23O")).toBeNull();
  });
  it("don't work without the server's key", () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(() => hashRideSecret("x")).toThrow();
  });
});
