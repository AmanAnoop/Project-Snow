// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = () => void;
const realtime = {
  user: { id: "u1" } as { id: string } | null,
  bindings: [] as Array<{ kind: string; event: string; schema: string; table: string; filter?: string; handler: Handler }>,
  removed: 0,
  subscribed: 0,
  /** Replace to control when the signed-in user lookup finishes. */
  getUser: null as null | (() => Promise<{ data: { user: { id: string } | null } }>),
};

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const channel = {
      on(kind: string, opts: { event: string; schema: string; table: string; filter?: string }, handler: Handler) {
        realtime.bindings.push({ kind, ...opts, handler });
        return channel;
      },
      subscribe: () => { realtime.subscribed += 1; return channel; },
    };
    return {
      auth: { getUser: () => (realtime.getUser ? realtime.getUser() : Promise.resolve({ data: { user: realtime.user } })) },
      channel: () => channel,
      removeChannel: async () => { realtime.removed += 1; return "ok"; },
    };
  },
}));

import { useUnreadNotifications } from "@/hooks/use-unread-notifications";

let unread = 2;
beforeEach(() => {
  unread = 2;
  realtime.user = { id: "u1" };
  realtime.bindings = [];
  realtime.removed = 0;
  realtime.subscribed = 0;
  realtime.getUser = null;
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ unread }) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("alert badge", () => {
  it("updates live when a new alert arrives, with no page refresh", async () => {
    const { result } = renderHook(() => useUnreadNotifications());
    await waitFor(() => expect(result.current.count).toBe(2));
    await waitFor(() => expect(realtime.bindings).toHaveLength(1));
    // Every change (new, read, deleted) to this person's own alerts.
    expect(realtime.bindings[0]).toMatchObject({ kind: "postgres_changes", event: "*", schema: "public", table: "notifications", filter: "user_id=eq.u1" });
    expect(realtime.subscribed).toBe(1);

    unread = 3;
    await act(async () => { realtime.bindings[0].handler(); });
    await waitFor(() => expect(result.current.count).toBe(3));

    // Reading alerts on another device clears them here too.
    unread = 0;
    await act(async () => { realtime.bindings[0].handler(); });
    await waitFor(() => expect(result.current.count).toBe(0));
  });

  it("catches up when a sleeping phone wakes", async () => {
    const { result } = renderHook(() => useUnreadNotifications());
    await waitFor(() => expect(result.current.count).toBe(2));
    unread = 5;
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(result.current.count).toBe(5));
    unread = 6;
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(result.current.count).toBe(6));
  });

  it("listens only to the signed-in person's own alerts, and not at all when signed out", async () => {
    realtime.user = null;
    const { result } = renderHook(() => useUnreadNotifications());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => {});
    expect(realtime.bindings).toHaveLength(0);
  });

  it("does not start listening if the screen closed before the sign-in check finished", async () => {
    let finish: (v: { data: { user: { id: string } } }) => void = () => {};
    realtime.getUser = () => new Promise((resolve) => { finish = resolve; });
    const { unmount } = renderHook(() => useUnreadNotifications());
    unmount();
    await act(async () => { finish({ data: { user: { id: "u1" } } }); });
    expect(realtime.bindings).toHaveLength(0);
  });

  it("never shows a negative count", async () => {
    unread = -4;
    const { result } = renderHook(() => useUnreadNotifications());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.count).toBe(0);
  });

  it("stops listening when the screen closes", async () => {
    const { unmount } = renderHook(() => useUnreadNotifications());
    await waitFor(() => expect(realtime.bindings).toHaveLength(1));
    unmount();
    expect(realtime.removed).toBe(1);
  });
});
