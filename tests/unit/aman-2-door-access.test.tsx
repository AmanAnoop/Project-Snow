// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CheckInPage from "@/app/(app)/events/[id]/checkin/page";

const mocks = vi.hoisted(() => ({ eventId: "event-a", rpc: vi.fn(), from: vi.fn() }));

vi.mock("next/navigation", () => ({ useParams: () => ({ id: mocks.eventId }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => mocks }));
vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgTimeZone: "America/Chicago" }) }));
vi.mock("@/components/events/door-scanner", () => ({ DoorScanner: () => <div>Camera mounted</div> }));

beforeEach(() => {
  mocks.eventId = "event-a";
  mocks.rpc.mockReset();
  mocks.from.mockReset().mockImplementation((table: string) => {
    const result = Promise.resolve({ data: [], error: null });
    const query = Object.assign(result, {
      select: () => query,
      eq: () => query,
      in: () => query,
      order: () => query,
      single: async () => ({ data: { title: "Practice", org_id: "chapter-a" }, error: null }),
    });
    if (table === "event_rsvps") {
      return Object.assign(query, { order: async () => ({
        data: [{ id: "rsvp-a", guest_name: "Example Guest", status: "going", checked_in: false }],
        error: null,
      }) });
    }
    return query;
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("confirmed door access", () => {
  it("waits for the event permission before an allowed officer can use the camera or list", async () => {
    let confirmAccess!: (result: { data: boolean; error: null }) => void;
    const permission = new Promise<{ data: boolean; error: null }>((resolve) => { confirmAccess = resolve; });
    mocks.rpc.mockReturnValue({ abortSignal: () => permission });
    render(<CheckInPage />);

    expect(mocks.rpc).toHaveBeenCalledWith("has_event_permission", { p_event_id: "event-a", p_permission: "scan_tickets" });
    expect(screen.getByRole("status").textContent).toContain("Checking door access");
    expect(mocks.from).not.toHaveBeenCalled();
    expect(screen.queryByText("Camera mounted")).toBeNull();
    expect(screen.queryByRole("button", { name: "By name" })).toBeNull();

    confirmAccess({ data: true, error: null });
    await screen.findByText("Camera mounted");
    fireEvent.click(screen.getByRole("button", { name: "By name" }));
    await screen.findByText("Example Guest");
  });

  it.each(["plain member", "suspended member", "officer from another chapter"])(
    "keeps the door closed for a %s when the server denies access",
    async () => {
      mocks.rpc.mockReturnValue({ abortSignal: async () => ({ data: false, error: null }) });
      render(<CheckInPage />);

      await screen.findByText("You aren't on the door for this event");
      fireEvent(window, new Event("online"));
      expect(mocks.from).not.toHaveBeenCalled();
      expect(screen.queryByText("Camera mounted")).toBeNull();
      expect(screen.queryByRole("button", { name: "By name" })).toBeNull();
    },
  );

  it("offers Retry after a failed check and opens the door after confirmation", async () => {
    mocks.rpc
      .mockReturnValueOnce({ abortSignal: async () => ({ data: null, error: { message: "Offline" } }) })
      .mockReturnValueOnce({ abortSignal: async () => ({ data: true, error: null }) });
    render(<CheckInPage />);

    await screen.findByText("Couldn't check door access");
    expect(mocks.from).not.toHaveBeenCalled();
    expect(screen.queryByText("Camera mounted")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("Camera mounted");
  });

  it("offers Retry if the access check times out", async () => {
    vi.useFakeTimers();
    mocks.rpc.mockReturnValue({ abortSignal: () => new Promise(() => {}) });
    render(<CheckInPage />);

    await act(async () => vi.advanceTimersByTimeAsync(10000));
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("checks again on navigation and ignores a late response for the previous event", async () => {
    let confirmPrevious!: (result: { data: boolean; error: null }) => void;
    const previous = new Promise<{ data: boolean; error: null }>((resolve) => { confirmPrevious = resolve; });
    mocks.rpc
      .mockReturnValueOnce({ abortSignal: () => previous })
      .mockReturnValueOnce({ abortSignal: async () => ({ data: false, error: null }) });
    const { rerender } = render(<CheckInPage />);

    mocks.eventId = "event-b";
    rerender(<CheckInPage />);
    await screen.findByText("You aren't on the door for this event");
    await act(async () => confirmPrevious({ data: true, error: null }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenLastCalledWith("has_event_permission", {
      p_event_id: "event-b", p_permission: "scan_tickets",
    }));
    expect(mocks.from).not.toHaveBeenCalled();
    expect(screen.queryByText("Camera mounted")).toBeNull();
  });
});
