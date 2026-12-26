// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let scan: ((result: { getText: () => string } | undefined) => void) | null = null;
const stop = vi.fn();
let cameraError: unknown = null;
vi.mock("@zxing/browser", () => ({
  BrowserQRCodeReader: class {
    async decodeFromConstraints(_c: unknown, _v: unknown, callback: typeof scan) {
      if (cameraError) throw cameraError;
      scan = callback;
      return { stop };
    }
  },
}));

import { DoorScanner } from "@/components/events/door-scanner";
import { askDoor, codeOwner, DOOR_TIMEOUT_MS, isTicketCode, readDoorAnswer, type DoorAnswer } from "@/lib/event-door";
import { isHelperAccessOpen } from "@/lib/event-time";

const ticket = (user: string, slot: number) => btoa(user + ":event-1:" + slot).replace(/=+$/, "") + ".signature" + slot;

beforeEach(() => {
  scan = null;
  cameraError = null;
  stop.mockReset();
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn() } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("reading the server's answer", () => {
  it("is green only when the server says it saved", () => {
    expect(readDoorAnswer(true, { success: true, memberName: "Jake" })).toMatchObject({ state: "in", name: "Jake" });
    expect(readDoorAnswer(true, { result: "checked_in", name: "Jake" }).state).toBe("in");
    expect(readDoorAnswer(true, { success: true, alreadyCheckedIn: true }).state).toBe("already");
    for (const body of [null, undefined, "", "<html>", {}, { name: "Jake" }, { success: "true" }]) {
      expect(readDoorAnswer(true, body).state).toBe("refused");
    }
  });
  it("is never green on an error status, whatever the body says", () => {
    expect(readDoorAnswer(false, { success: true, result: "checked_in" }).state).toBe("refused");
    expect(readDoorAnswer(false, { error: "This event was cancelled." })).toEqual({ state: "refused", message: "This event was cancelled." });
  });
  it("says it doesn't know when no answer arrives", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect(await askDoor("/x", {})).toEqual({ state: "unknown" });
  });
  it("stops waiting for an answer that never comes", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))));
    const asked = askDoor("/x", {});
    await vi.advanceTimersByTimeAsync(DOOR_TIMEOUT_MS + 1);
    expect(await asked).toEqual({ state: "unknown" });
  });
});

describe("codes", () => {
  it("knows the same person's next ticket, and tells two people apart", () => {
    expect(isTicketCode(ticket("user-1", 1))).toBe(true);
    expect(codeOwner(ticket("user-1", 1))).toBe(codeOwner(ticket("user-1", 2)));
    expect(codeOwner(ticket("user-1", 1))).not.toBe(codeOwner(ticket("user-2", 1)));
  });
});

describe("the scanner", () => {
  async function open(onCode: (code: string) => Promise<DoorAnswer>) {
    const onUseList = vi.fn();
    const view = render(<DoorScanner onCode={onCode} timeOf={() => "8:02 PM"} onUseList={onUseList} />);
    await act(async () => {});
    return { ...view, onUseList };
  }
  const show = (code: string) => act(async () => { scan?.({ getText: () => code }); });

  it("opens the camera without a tap and closes it on leaving", async () => {
    const { unmount } = await open(async () => ({ state: "unknown" }));
    expect(scan).not.toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Point at their ticket");
    unmount();
    expect(stop).toHaveBeenCalled();
  });

  it("shows nothing green until the save is confirmed", async () => {
    let finish: (answer: DoorAnswer) => void = () => {};
    await open(() => new Promise((resolve) => { finish = resolve; }));
    await show(ticket("user-1", 1));
    expect(screen.queryByText("Checked in")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Checking…");
    await act(async () => { finish({ state: "in", name: "Jake Smith", photoUrl: null, points: 0, at: null, row: null }); });
    expect(screen.getByText("Checked in")).toBeTruthy();
  });

  it("without a connection says Not saved yet, stays up, and lets them scan again", async () => {
    const onCode = vi.fn(async (): Promise<DoorAnswer> => ({ state: "unknown" }));
    await open(onCode);
    await show(ticket("user-1", 1));
    expect(screen.getByRole("alert").textContent).toContain("Not saved yet");
    expect(screen.queryByText("Checked in")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Scan again" }));
    await show(ticket("user-1", 2));
    expect(onCode).toHaveBeenCalledTimes(2);
  });

  it("doesn't check the same phone twice, and takes the next person at once", async () => {
    const onCode = vi.fn(async (): Promise<DoorAnswer> => ({ state: "in", name: "Jake", photoUrl: null, points: 0, at: null, row: null }));
    await open(onCode);
    await show(ticket("user-1", 1));
    fireEvent.click(screen.getByRole("button"));
    await show(ticket("user-1", 2));
    expect(onCode).toHaveBeenCalledTimes(1);
    await show(ticket("user-2", 2));
    expect(onCode).toHaveBeenCalledTimes(2);
  });

  it("says what to do when the camera is blocked", async () => {
    cameraError = Object.assign(new Error("x"), { name: "NotAllowedError" });
    const { onUseList } = await open(async () => ({ state: "unknown" }));
    expect(screen.getByRole("alert").textContent).toContain("Allow it for this site");
    fireEvent.click(screen.getByRole("button", { name: "Check in by name" }));
    expect(onUseList).toHaveBeenCalled();
  });
});

describe("event helpers panel", () => {
  const event = { starts_at: "2027-01-09T02:00:00Z", ends_at: "2027-01-09T06:00:00Z" };
  it("stays until six hours after the end, like the access itself", () => {
    expect(isHelperAccessOpen(event, new Date("2027-01-09T04:00:00Z"))).toBe(true);
    expect(isHelperAccessOpen(event, new Date("2027-01-09T11:59:00Z"))).toBe(true);
    expect(isHelperAccessOpen(event, new Date("2027-01-09T12:00:00Z"))).toBe(false);
  });
  it("counts from the start when no end was set", () => {
    expect(isHelperAccessOpen({ ...event, ends_at: null }, new Date("2027-01-09T07:59:00Z"))).toBe(true);
    expect(isHelperAccessOpen({ ...event, ends_at: null }, new Date("2027-01-09T08:00:00Z"))).toBe(false);
  });
});
