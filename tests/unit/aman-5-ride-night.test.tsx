// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
import { CarMap, lastSeen } from "@/components/rides/car-map";
import { DriverScreen } from "@/components/rides/driver-screen";
import { RideBoard } from "@/components/rides/ride-board";

let answer: unknown;
let sent: Array<{ url: string; body: Record<string, unknown> | null }>;
const base = { event_id: "e1", driver_id: "d1", first_name: "Dee", phone: "+15550100020", car: "Blue Civic", seats: 4, on_duty: true, confirmed: true, approved: true, ended: false, officer_phone: "+15550100001", event_title: "Formal" };
beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => { sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null }); return Response.json(answer); });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const steps = () => sent.map((s) => s.body?.action).filter((a) => a && a !== "view");
const openDrive = async (drive: object | null) => { answer = { drive }; render(<DriverScreen path="events/e1/drive" ask={{}} signUp={{ name: "", phone: "" }} />); await waitFor(() => expect(screen.queryByText("Opening…")).toBeNull()); };

describe("the driver's screen", () => {
  it("asks for the car and a promise, and nothing about a license number", async () => {
    await openDrive(null);
    const offer = screen.getByRole("button", { name: "Offer to drive" }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Dee" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "5550100020" } });
    fireEvent.change(screen.getByLabelText("Car"), { target: { value: "Blue Civic" } });
    expect(offer.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("I'm sober, licensed and insured"));
    await act(async () => { fireEvent.click(offer); });
    expect(sent.find((s) => s.body?.action === "sign_up")!.body).toMatchObject({ firstName: "Dee", car: "Blue Civic", seats: 4, confirmed: true });
    expect(screen.queryByText(/license number|policy/i)).toBeNull();
  });
  it("shows one address, the current stop, and one tap ends it", async () => {
    await openDrive({ ...base, stage: "driving", stops_left: 2, stop: { id: "r1", name: "Sam", group_size: 1, address: "200 Main St", lat: 30.6, lng: -96.3 } });
    expect(screen.getByRole("heading", { name: "Take Sam home" })).toBeTruthy();
    expect(screen.getByText("200 Main St")).toBeTruthy();
    const home = screen.getByRole("button", { name: "Sam is home" });
    await act(async () => { fireEvent.click(home); fireEvent.click(home); });
    expect(steps()).toEqual(["dropped_off"]);
  });
  it("offers Didn't come only after five minutes", async () => {
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    await openDrive({ ...base, stage: "boarding", pickup: { address: "1 Row", lat: 30.6, lng: -96.3 }, riders: [{ id: "r1", name: "Sam", group_size: 1, status: "arrived", arrived_at: at(2) }] });
    expect(screen.queryByRole("button", { name: "Didn't come" })).toBeNull();
    cleanup();
    await openDrive({ ...base, stage: "boarding", pickup: { address: "1 Row", lat: 30.6, lng: -96.3 }, riders: [{ id: "r1", name: "Sam", group_size: 1, status: "arrived", arrived_at: at(6) }] });
    expect(screen.getByRole("button", { name: "Didn't come" })).toBeTruthy();
  });
  it.each([["not_ready", {}], ["waiting", {}], ["to_pickup", { pickup: { address: "1 Row", lat: 1, lng: 1 }, riders: [] }]])("always has the officer and 911 to call: %s", async (stage, extra) => {
    await openDrive({ ...base, stage, ...extra });
    expect(screen.getByRole("link", { name: "911" }).getAttribute("href")).toBe("tel:911");
    expect(screen.getByRole("link", { name: "Call the officer" })).toBeTruthy();
  });
});

describe("where the car is", () => {
  const driving = { ...base, stage: "to_pickup", pickup: { address: "1 Row", lat: 1, lng: 1 }, riders: [] };
  const phone = (geolocation: object | undefined) => vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { geolocation }));
  it("is sent about every ten seconds, only during a drive", async () => {
    let tell: (p: object) => void = () => {};
    const clearWatch = vi.fn();
    phone({ watchPosition: (ok: (p: object) => void) => { tell = ok; return 7; }, clearWatch });
    await openDrive({ ...base, stage: "waiting" });
    act(() => tell({ coords: { latitude: 1, longitude: 1 } }));
    expect(steps()).toEqual([]);
    cleanup();
    await openDrive(driving);
    act(() => { tell({ coords: { latitude: 30.6, longitude: -96.3 } }); tell({ coords: { latitude: 30.7, longitude: -96.3 } }); });
    expect(sent.filter((s) => s.body?.action === "place").map((s) => s.body!.lat)).toEqual([30.6]);
    cleanup();
    expect(clearWatch).toHaveBeenCalledWith(7);
  });
  it.each([["refused", { watchPosition: (_ok: unknown, no: () => void) => { no(); return 1; }, clearWatch: () => {} }], ["missing", undefined]])("the drive goes on when location is %s", async (_what, geolocation) => {
    phone(geolocation);
    await openDrive(driving);
    expect(screen.getByText(/You can drive without it/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "I'm here" })); });
    expect(steps()).toEqual(["arrived"]);
  });
  it.each([[5, "just now"], [42, "40 seconds ago"], [58, "1 minute ago"], [170, "3 minutes ago"]])("%s seconds is %s", (seconds, words) => {
    expect(lastSeen(new Date(1_000_000_000_000 - seconds * 1000).toISOString(), 1_000_000_000_000)).toBe(words);
  });
  it("shows the words without a map", async () => {
    vi.stubGlobal("fetch", async () => new Response(null, { status: 204 }));
    render(<CarMap ride="r" car={{ seenAt: new Date().toISOString(), minutesAway: 4 }} />);
    expect(await screen.findByText("About 4 minutes away. Last seen just now.")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });
});

const rider = (id: string, over = {}) => ({ id, name: `Rider ${id}`, group_size: 1, status: "waiting", requested_at: new Date(Date.now() - 5 * 60_000).toISOString(), times_passed: 0, front: false, front_reason: null, driver_id: null, for_someone_else: false, ...over });
const car = (id: string, over = {}) => ({ id, name: `Driver ${id}`, phone: null, car: "Blue Civic", seats: 4, confirmed: true, approved: true, on_duty: true, ended: false, outside: false, from: null, ...over });
const night = (over = {}) => ({ rides: { open: true, pickup_address: "1 Row", pickup_lat: 30.6, pickup_lng: -96.3, officer_phone: null, code: "ABC234", last_call_at: null, ends_at: new Date(Date.now() + 3 * 60 * 60_000).toISOString(), home: 3, requests: [], drivers: [], links: [], on_shift: [], problems: [], places: [], ...over } });
const openBoard = async (over = {}) => { answer = night(over); render(<RideBoard eventId="e1" />); await screen.findByText("In line"); };

describe("the officer's board", () => {
  it("approves a driver with one tap", async () => {
    await openBoard({ drivers: [car("a", { approved: false, on_duty: false })] });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Approve Driver a" })); });
    expect(sent.find((s) => s.url.endsWith("/drivers"))!.body).toEqual({ driverId: "a", action: "approve" });
  });
  it("says so when people wait and no car is driving", async () => {
    await openBoard({ requests: [rider("a")], drivers: [car("a", { on_duty: false })] });
    expect(screen.getByRole("alert").textContent).toMatch(/no car is driving/);
  });
  it("warns about a long wait, and about a car that can't go on", async () => {
    await openBoard({ requests: [rider("a", { requested_at: new Date(Date.now() - 25 * 60_000).toISOString() }), rider("b", { status: "picked_up", driver_id: "a" })], drivers: [car("a")], problems: ["a"] });
    expect(screen.getByText(/waited 25 minutes/)).toBeTruthy();
    expect(screen.getByText(/can't keep driving/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Rider b got home" })); });
    expect(sent.find((s) => s.url.endsWith("/requests"))!.body).toEqual({ requestId: "b", action: "home" });
  });
  it("says when each car was last seen", async () => {
    await openBoard({ drivers: [car("a"), car("b")], places: [{ id: "b", seen_at: new Date().toISOString() }] });
    expect(screen.getByText(/On the map: A, last seen just now/).closest("li")!.textContent).toContain("Driver b");
  });
  it("makes the last call, and takes it back", async () => {
    await openBoard();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Last call" })); });
    expect(sent.find((s) => s.body && "lastCall" in s.body)!.body).toEqual({ lastCall: true });
    cleanup(); sent = [];
    await openBoard({ last_call_at: new Date().toISOString() });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Take back last call" })); });
    expect(sent.find((s) => s.body && "lastCall" in s.body)!.body).toEqual({ lastCall: false });
  });
  it("keeps the last board on screen when the connection drops", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await openBoard({ requests: [rider("a")], drivers: [car("a")] });
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(screen.getByText(/may be out of date/)).toBeTruthy();
    expect(screen.getByText("Rider a")).toBeTruthy();
    vi.useRealTimers();
  });
  it("starts with only the pickup point, which works with the phone's location", async () => {
    answer = { rides: null };
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { geolocation: { getCurrentPosition: (ok: (p: object) => void) => ok({ coords: { latitude: 30.6, longitude: -96.3 } }) } }));
    render(<RideBoard eventId="e1" />);
    fireEvent.change(await screen.findByLabelText("Pickup point"), { target: { value: "1 Row" } });
    fireEvent.click(screen.getByRole("button", { name: "Use where I am" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Turn on rides" })); });
    expect(sent.find((s) => s.body?.address)!.body).toEqual({ address: "1 Row", lat: 30.6, lng: -96.3, officerPhone: null });
  });
});
