// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let signedIn: string | null;
let calls: Array<{ name: string; args: unknown }>;
let failure: { code: string; message: string } | null;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: signedIn } : null } }) },
    rpc: async (name: string, args: unknown) => { calls.push({ name, args }); return { data: null, error: failure }; },
    from(table: string) {
      const filters: string[] = [];
      const q = {
        delete: () => { calls.push({ name: `${table}.delete`, args: filters }); return q; },
        eq: (c: string, v: unknown) => { filters.push(`${c}=${v}`); return q; },
        then: (resolve: (x: unknown) => unknown) => Promise.resolve({ data: null, error: failure }).then(resolve),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { DELETE, POST } from "@/app/api/push/subscribe/route";
import { usePushNotifications } from "@/hooks/use-push-notifications";

const ENDPOINT = "https://push.test/abc";
const send = (method: "POST" | "DELETE", body: object) => new Request("https://t.test/api/push/subscribe", { method, body: JSON.stringify(body) });
const subscribe = () => POST(send("POST", { endpoint: ENDPOINT, keys: { p256dh: "k", auth: "a" } }));

beforeEach(() => { signedIn = "u-new"; calls = []; failure = null; vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("a phone that changes hands", () => {
  it("moves to the signed-in person in one database step", async () => {
    expect((await subscribe()).status).toBe(200);
    expect(calls).toEqual([{ name: "claim_push_device", args: expect.objectContaining({ p_endpoint: ENDPOINT, p_p256dh: "k", p_auth: "a" }) }]);
  });

  it("isn't reported as saved when the move was refused or failed", async () => {
    failure = { code: "42501", message: "Alerts for this device couldn't be moved to you. Turn them off and on again." };
    const refused = await subscribe();
    expect([refused.status, (await refused.json()).error]).toEqual([403, failure.message]);
    failure = { code: "XX000", message: "connection lost" };
    const failed = await subscribe();
    expect([failed.status, (await failed.json()).error]).toEqual([500, "That could not be saved. Try again."]);
  });

  it("a signed-out person can't turn alerts on or clear anyone's", async () => {
    signedIn = null;
    expect((await subscribe()).status).toBe(401);
    expect((await DELETE(send("DELETE", {}))).status).toBe(401);
    expect(calls).toEqual([]);
  });
});

describe("turning alerts off", () => {
  it("removes one device, or all of the person's own, and says when it couldn't", async () => {
    expect((await DELETE(send("DELETE", { endpoint: ENDPOINT }))).status).toBe(200);
    expect((await DELETE(send("DELETE", {}))).status).toBe(200);
    expect(calls.map((c) => c.args)).toEqual([["user_id=u-new", `endpoint=${ENDPOINT}`], ["user_id=u-new"]]);
    failure = { code: "XX000", message: "connection lost" };
    expect((await DELETE(send("DELETE", {}))).status).toBe(500);
  });
});

describe("signing in on a phone that already has alerts", () => {
  beforeEach(() => {
    const subscription = { toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: "k", auth: "a" } }) };
    const registration = { pushManager: { getSubscription: async () => subscription } };
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => registration, ready: Promise.resolve(registration) } });
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", { permission: "granted" });
  });

  it("shows alerts as on once the phone is theirs", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => POST(new Request("https://t.test/api/push/subscribe", init))));
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(result.current.subscribed).toBe(true));
    expect(calls.map((c) => c.name)).toEqual(["claim_push_device"]);
  });

  it.each([["refused", async () => new Response("{}", { status: 403 })], ["not answered", async () => { throw new TypeError("offline"); }]])("doesn't when the move is %s", async (_how, answer) => {
    const fetch = vi.fn(answer);
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() => usePushNotifications());
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await waitFor(() => expect(result.current.permission).toBe("granted"));
    expect(result.current.subscribed).toBe(false);
  });
});
