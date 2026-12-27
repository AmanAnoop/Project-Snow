// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
const signOut = vi.hoisted(() => ({ result: { error: null } as { error: unknown } }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: async () => signOut.result } }) }));

import { clearDeviceStore, clearThisDevice, endSession, KEPT_ON_SIGN_OUT, unsentChanges } from "@/hooks/use-sign-out";

/** A Storage with real key order, like the browser's. */
function memoryStore(entries: Record<string, string> = {}) {
  const map = new Map(Object.entries(entries));
  return {
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
    keys: () => [...map.keys()],
  };
}
const queued = (id: string) => JSON.stringify({ id, label: "Check in Fake Sam", payload: {}, addedAt: 1, refused: null });

describe("what signing out keeps and clears", () => {
  it("counts unsent changes from every queue on the phone, including event door queues", () => {
    const store = memoryStore({
      "door:u1:org1:ev1:a1": queued("a1"),
      "door:u1:org1:ev2:b2": queued("b2"),
      "tasks:u1:org1:c3": queued("c3"),
      "touse-theme-v2": "dark",
      "roster-last-import:org1": JSON.stringify({ batchId: "x" }),
      "broken:z": "{not json",
      "mismatch:other": queued("not-the-key"),
    });
    expect(unsentChanges(store)).toBe(3);
  });

  it("clears everything but the look of the app", () => {
    const store = memoryStore({
      "door:u1:org1:ev1:a1": queued("a1"),
      "roster-last-import:org1": "{}",
      "some-future-feature": "private",
      "touse-theme-v2": "dark",
      "touse.sidebar.more": "1",
      "touse-events-view": "list",
    });
    clearDeviceStore(store);
    expect(store.keys().sort()).toEqual([...KEPT_ON_SIGN_OUT].sort());
  });
});

describe("clearing this device", () => {
  let unsubscribe: ReturnType<typeof vi.fn>;
  let fetchCalls: Array<{ url: string; init?: RequestInit }>;
  let deleted: string[];

  beforeEach(() => {
    unsubscribe = vi.fn(async () => true);
    fetchCalls = [];
    deleted = [];
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.localStorage.setItem("touse-theme-v2", "light");
    window.localStorage.setItem("door:u1:org1:ev1:a1", queued("a1"));
    window.sessionStorage.setItem("draft", "private");
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { fetchCalls.push({ url, init }); return new Response("{}"); }));
    vi.stubGlobal("caches", {
      keys: async () => ["touse-shell-v2", "next-data", "images"],
      delete: async (name: string) => { deleted.push(name); return true; },
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ endpoint: "https://push.test/abc", unsubscribe }) } }) },
    });
  });

  it("tells the server to stop alerts, then ends them in the browser, and clears stored data", async () => {
    await clearThisDevice();
    expect(fetchCalls).toEqual([{ url: "/api/push/subscribe", init: expect.objectContaining({ method: "DELETE", body: JSON.stringify({ endpoint: "https://push.test/abc" }) }) }]);
    expect(unsubscribe).toHaveBeenCalled();
    expect(window.localStorage.getItem("door:u1:org1:ev1:a1")).toBeNull();
    expect(window.localStorage.getItem("touse-theme-v2")).toBe("light");
    expect(window.sessionStorage.length).toBe(0);
    expect(deleted.sort()).toEqual(["images", "next-data"]);
  });

  it("still ends alerts in the browser when the server can't be reached", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(await clearThisDevice()).toBe(true);
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("says so when neither the server nor the browser could end alerts", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    unsubscribe.mockResolvedValue(false);
    expect(await clearThisDevice()).toBe(false);
  });

  it("works where alerts were never turned on or refused", async () => {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { getRegistration: async () => undefined },
    });
    await expect(clearThisDevice()).resolves.toBe(true);
    expect(fetchCalls).toEqual([]);
  });
});

describe("the service worker", () => {
  const source = readFileSync(join(process.cwd(), "public/sw.js"), "utf8");

  /** Runs sw.js with a pretend worker scope and returns its event handlers. */
  function loadWorker(cached: Record<string, Response>, network: () => Promise<Response>) {
    const handlers: Record<string, (event: unknown) => void> = {};
    const self = {
      addEventListener: (type: string, fn: (event: unknown) => void) => { handlers[type] = fn; },
      location: { origin: "https://app.test" },
      registration: { navigationPreload: null, showNotification: vi.fn() },
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn() },
    };
    const caches = {
      open: async () => ({ addAll: vi.fn(async () => {}) }),
      keys: async () => [],
      match: async (url: string) => cached[url],
      delete: vi.fn(),
    };
    new Function("self", "caches", "fetch", "clients", source)(self, caches, network, { openWindow: vi.fn() });
    return handlers;
  }

  async function navigate(handlers: Record<string, (event: unknown) => void>, url: string, mode = "navigate") {
    const answer: { current: Promise<Response> | null } = { current: null };
    handlers.fetch({ request: { url, mode, method: "GET" }, preloadResponse: Promise.resolve(undefined), respondWith: (p: Promise<Response>) => { answer.current = p; } });
    return answer.current ? await answer.current : null;
  }

  it("shows the offline page only when a page can't load", async () => {
    const offline = new Response("offline page");
    const handlers = loadWorker({ "/offline.html": offline }, async () => { throw new TypeError("no network"); });
    expect(await (await navigate(handlers, "https://app.test/home"))!.text()).toBe("offline page");
  });

  it("passes pages through from the network when there is one", async () => {
    const handlers = loadWorker({}, async () => new Response("live page"));
    expect(await (await navigate(handlers, "https://app.test/home"))!.text()).toBe("live page");
  });

  it("never answers API calls, files or other sites", async () => {
    const handlers = loadWorker({}, async () => new Response("x"));
    expect(await navigate(handlers, "https://app.test/api/payments", "cors")).toBeNull();
    expect(await navigate(handlers, "https://other.test/page")).toBeNull();
  });

  it("keeps only the offline page and its icon", () => {
    expect(source).toMatch(/cache\.addAll\(\[OFFLINE_URL, "\/icons\/icon-192\.png"\]\)/);
    expect(source.match(/cache\.put|\.put\(/g)).toBeNull();
  });
});

describe("ending the session", () => {
  beforeEach(() => {
    for (const name of ["sb-proj-auth-token", "sb-proj-auth-token.0", "sb-proj-auth-token.1", "other"]) document.cookie = `${name}=x; path=/`;
  });

  it("leaves cookies to the sign-out call when the server answers", async () => {
    signOut.result = { error: null };
    await endSession();
    expect(document.cookie).toContain("sb-proj-auth-token=x");
  });

  it("removes the session cookies itself when offline, and nothing else", async () => {
    signOut.result = { error: new Error("Failed to fetch") };
    await endSession();
    expect(document.cookie).not.toMatch(/sb-proj-auth-token/);
    expect(document.cookie).toContain("other=x");
  });
});
