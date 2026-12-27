// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  signOut: vi.fn(), confirm: vi.fn(), toast: { success: vi.fn(), error: vi.fn() }, steps: [] as string[],
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: mock.signOut } }) }));
vi.mock("@/components/ui/confirm-dialog", () => ({ useConfirm: () => mock.confirm }));
vi.mock("react-hot-toast", () => ({ default: mock.toast }));

import { useSignOut } from "@/hooks/use-sign-out";

let serverStatus: number | "offline";
let unsubscribed: boolean;
const assign = vi.fn();

beforeEach(() => {
  serverStatus = 200;
  unsubscribed = true;
  mock.steps = [];
  mock.signOut.mockReset().mockImplementation(async (options?: { scope?: string }) => { mock.steps.push(`sign out ${options?.scope ?? "with no scope"}`); return { error: null }; });
  mock.confirm.mockReset().mockResolvedValue(true);
  mock.toast.error.mockReset();
  assign.mockReset();
  window.localStorage.clear();
  window.localStorage.setItem("roster-last-import:org1", "private");
  window.localStorage.setItem("touse-theme-v2", "dark");
  vi.stubGlobal("location", { ...window.location, assign });
  vi.stubGlobal("caches", { keys: async () => ["pages"], delete: async (name: string) => { mock.steps.push(`clear ${name}`); return true; } });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    mock.steps.push(`alerts off ${init.body}`);
    if (serverStatus === "offline") throw new TypeError("offline");
    return new Response("{}", { status: serverStatus });
  }));
  const subscription = { endpoint: "https://push.test/abc", unsubscribe: async () => { mock.steps.push("unsubscribe"); return unsubscribed; } };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true, value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => subscription } }) },
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const signOut = (options?: { everywhere?: boolean }) => renderHook(() => useSignOut()).result.current("/login", options);
const stillHere = () => {
  expect(window.localStorage.getItem("roster-last-import:org1")).toBe("private");
  expect(assign).not.toHaveBeenCalled();
};

describe("signing out all devices", () => {
  it("stops alerts everywhere, ends every session, then clears this device like any sign-out", async () => {
    expect(await signOut({ everywhere: true })).toBe(true);
    expect(mock.steps).toEqual(["alerts off {}", "unsubscribe", "sign out global", "clear pages"]);
    expect(window.localStorage.getItem("roster-last-import:org1")).toBeNull();
    expect(window.localStorage.getItem("touse-theme-v2")).toBe("dark");
    expect(assign).toHaveBeenCalledWith("/login");
  });

  it.each(["offline", 500] as const)("changes nothing and says so when the server can't do it (%s)", async (status) => {
    serverStatus = status;
    expect(await signOut({ everywhere: true })).toBe(false);
    expect(mock.steps).toEqual(["alerts off {}"]);
    expect(mock.toast.error).toHaveBeenCalledWith(expect.stringContaining("weren't signed out"));
    stillHere();
  });

  it("doesn't claim the devices are out when ending the sessions fails", async () => {
    mock.signOut.mockResolvedValue({ error: new Error("down") });
    expect(await signOut({ everywhere: true })).toBe(false);
    expect(mock.toast.error).toHaveBeenCalledWith(expect.stringContaining("your devices weren't signed out"));
    stillHere();
  });

  it("asks before throwing away changes that haven't been sent", async () => {
    window.localStorage.setItem("door:u1:a1", JSON.stringify({ id: "a1", label: "Check in", addedAt: 1 }));
    mock.confirm.mockResolvedValue(false);
    expect(await signOut({ everywhere: true })).toBe(false);
    expect(mock.steps).toEqual([]);
    stillHere();
  });
});

describe("signing out of this device", () => {
  it("ends only this session, so other devices stay signed in", async () => {
    expect(await signOut()).toBe(true);
    expect(mock.signOut.mock.calls).toEqual([[{ scope: "local" }]]);
    expect(mock.steps).toEqual(['alerts off {"endpoint":"https://push.test/abc"}', "unsubscribe", "clear pages", "sign out local"]);
  });
});

describe("signing out of this device when alerts can't be stopped", () => {
  beforeEach(() => { serverStatus = 500; unsubscribed = false; });

  it("says alerts may still come, and staying keeps everything", async () => {
    mock.confirm.mockResolvedValue(false);
    expect(await signOut()).toBe(false);
    expect(mock.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Alerts may still come to this device" }));
    expect(mock.signOut).not.toHaveBeenCalled();
    stillHere();
  });

  it("still signs out if they choose to", async () => {
    expect(await signOut()).toBe(true);
    expect(mock.steps).toContain("sign out local");
    expect(assign).toHaveBeenCalledWith("/login");
  });

  it("treats a failed look-up as not stopped, and warns", async () => {
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true, value: { getRegistration: async () => { throw new Error("blocked"); } },
    });
    mock.confirm.mockResolvedValue(false);
    expect(await signOut()).toBe(false);
    expect(mock.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Alerts may still come to this device" }));
    stillHere();
  });

  it("asks nothing when the browser ended them, even with no connection", async () => {
    serverStatus = "offline";
    unsubscribed = true;
    expect(await signOut()).toBe(true);
    expect(mock.confirm).not.toHaveBeenCalled();
  });
});
