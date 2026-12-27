import { beforeEach, describe, expect, it, vi } from "vitest";

// The real limits, with the database's counters in small. Everyone is on one network, and there is no map.
const db = vi.hoisted(() => ({ hits: new Map<string, number>(), down: false, right: "" }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/platform-secrets", () => ({ ensurePlatformSecretsLoaded: async () => {}, getPlatformSecretSync: () => undefined }));
vi.mock("@/lib/supabase/server", () => {
  const answer = (fn: string, args: Record<string, unknown>) => {
    if (fn === "ride_open") return { data: args.p_code_hash === db.right ? { event_id: "e1", link_id: null, pickup_lat: 30.6, pickup_lng: -96.3 } : null, error: null };
    if (fn === "ride_request") return { data: "id", error: null };
    if (db.down) return { data: null, error: { message: "down" } };
    if (fn === "ride_wrong_codes") return { data: db.hits.get(String(args.p_key)) ?? 0, error: null };
    if (fn === "take_rate_limit") {
      const hits = (db.hits.get(String(args.p_key)) ?? 0) + 1;
      db.hits.set(String(args.p_key), hits);
      return { data: { allowed: hits <= Number(args.p_limit), retry_after: 60 }, error: null };
    }
    return { data: null, error: null };
  };
  const rpc = (fn: string, args: Record<string, unknown>) => {
    const done = Promise.resolve(answer(fn, args));
    return Object.assign(done, { maybeSingle: () => done, abortSignal: () => ({ single: () => done }) });
  };
  return { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }), createServiceClient: async () => ({ rpc }) };
});

const NIGHT = "ABC234";
let network = 0;
let search: (r: Request) => Promise<Response>;
const post = (route: (r: Request) => Promise<Response>, body: object) => route(new Request("https://t.test/api", { method: "POST", headers: { "x-forwarded-for": `10.0.0.${network}` }, body: JSON.stringify(body) }));
beforeEach(async () => {
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key");
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { hashRideSecret } = await import("@/lib/rides/tokens");
  Object.assign(db, { hits: new Map(), down: false, right: hashRideSecret(NIGHT) });
  network += 1;
  search = (await import("@/app/api/rides/public/places/route")).POST;
});

describe("a party on one network", () => {
  it("40 people with the code each type their address, with the map down", async () => {
    for (let person = 0; person < 40; person += 1) {
      for (let letter = 0; letter < 12; letter += 1) {
        const res = await post(search, { code: NIGHT, q: `200 main ${letter}` });
        expect([person, letter, res.status, (await res.json()).mapDown]).toEqual([person, letter, 200, true]);
      }
    }
  });
  it("and all 40 get from the code to a place in line", async () => {
    const [open, map, ask] = (await Promise.all([import("@/app/api/rides/public/open/route"), import("@/app/api/rides/public/map/route"), import("@/app/api/rides/public/request/route")])).map((m) => m.POST);
    for (let person = 0; person < 40; person += 1) {
      const steps = [await post(open, { code: NIGHT }), await post(search, { code: NIGHT, q: "200 main" }), await post(map, { code: NIGHT, lat: 30.6, lng: -96.3 }), await post(map, { code: NIGHT, lat: 30.61, lng: -96.3 }),
        await post(ask, { code: NIGHT, ride: String(person).padStart(43, "r"), name: "Sam", phone: `(555) 010-00${String(person).padStart(2, "0")}`, groupSize: 1, address: `${person} Main St` })];
      expect([person, ...steps.map((r) => r.status)]).toEqual([person, 200, 200, 204, 204, 201]);
    }
  });
  it.each([["", false], [", also when the shared count can't be read", true]])("guessing codes stops after 60 wrong ones, for the right one too%s", async (_what, down) => {
    db.down = down;
    for (let i = 0; i < 60; i += 1) expect((await post(search, { code: "ZZZZZ2", q: "200 main" })).status).toBe(404);
    expect((await post(search, { code: "ZZZZZ3", q: "200 main" })).status).toBe(429);
    expect((await post(search, { code: NIGHT, q: "200 main" })).status).toBe(429);
    // Links aren't guessed, so they still open.
    expect((await post(search, { token: "t".repeat(43), q: "200 main" })).status).toBe(404);
  });
  it("counts wrong codes from every server together", async () => {
    const { createHmac } = await import("node:crypto");
    db.hits.set(createHmac("sha256", "test-key").update(`ride-code:10.0.0.${network}`).digest("hex"), 60);
    expect((await post(search, { code: NIGHT, q: "200 main" })).status).toBe(429);
  });
});
