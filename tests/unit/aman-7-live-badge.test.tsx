// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Binding = { event: string; schema: string; table: string; filter?: string };

// Stands in for the realtime server: it delivers a row change only to
// subscribed channels whose table and filter match, as Supabase does.
const live = vi.hoisted(() => ({
  userId: "member-1" as string | null,
  channels: new Set<{ subscribed: boolean; bindings: Array<{ on: unknown; handler: () => void }> }>(),
}));

function deliver(table: string, row: Record<string, string>) {
  for (const channel of live.channels) {
    if (!channel.subscribed) continue;
    for (const { on, handler } of channel.bindings) {
      const b = on as Binding;
      const [column, value] = (b.filter ?? "").split("=eq.");
      if (b.table === table && (!b.filter || row[column] === value)) handler();
    }
  }
}

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: live.userId ? { id: live.userId } : null } }) },
    channel: () => {
      const channel = {
        subscribed: false,
        bindings: [] as Array<{ on: unknown; handler: () => void }>,
        on(_type: string, on: unknown, handler: () => void) {
          channel.bindings.push({ on, handler });
          return channel;
        },
        subscribe() {
          channel.subscribed = true;
          return channel;
        },
      };
      live.channels.add(channel);
      return channel;
    },
    removeChannel: async (channel: never) => {
      live.channels.delete(channel);
      return "ok";
    },
  }),
}));

import { NotificationBell } from "@/components/notifications/notification-bell";

let unread = 0;
const fetchCount = vi.fn(async () => Response.json({ unread }));

beforeEach(() => {
  unread = 0;
  live.userId = "member-1";
  live.channels.clear();
  fetchCount.mockClear();
  vi.stubGlobal("fetch", fetchCount);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const bell = () => screen.getByRole("link").getAttribute("aria-label");
const listening = () => waitFor(() => expect([...live.channels].some((c) => c.subscribed)).toBe(true));

describe("the alert badge", () => {
  it("goes up when an alert arrives and clears when it is read, without a refresh", async () => {
    render(<NotificationBell />);
    await listening();
    expect(bell()).toBe("Notifications");

    unread = 1;
    act(() => deliver("notifications", { user_id: "member-1" }));
    await waitFor(() => expect(bell()).toBe("1 unread notifications"));
    expect(screen.getByText("1")).toBeTruthy();

    // Read on another device: the same person's row changes.
    unread = 0;
    act(() => deliver("notifications", { user_id: "member-1" }));
    await waitFor(() => expect(bell()).toBe("Notifications"));
  });

  it("does not react to another person's alert", async () => {
    render(<NotificationBell />);
    await listening();
    await waitFor(() => expect(fetchCount).toHaveBeenCalledTimes(1));
    act(() => deliver("notifications", { user_id: "member-2" }));
    expect(fetchCount).toHaveBeenCalledTimes(1);
  });

  it("catches up when a sleeping phone wakes", async () => {
    render(<NotificationBell />);
    await listening();
    unread = 120;
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(screen.getByText("99+")).toBeTruthy());
  });

  it("stops listening when the screen closes, and never listens when signed out", async () => {
    const { unmount } = render(<NotificationBell />);
    await listening();
    unmount();
    expect(live.channels.size).toBe(0);

    live.userId = null;
    render(<NotificationBell />);
    await waitFor(() => expect(fetchCount).toHaveBeenCalledTimes(2));
    expect(live.channels.size).toBe(0);
  });
});
