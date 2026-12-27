// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RiderApp } from "@/components/rides/rider-app";
import type { RiderView } from "@/lib/rides/rider-view";

const TOKEN = "t".repeat(43);
const OPEN = { eventTitle: "Formal", pickup: "1 Fraternity Row", lat: 30.6, lng: -96.3, officerPhone: "+15550100001", lastCall: false, mostSeats: 4, you: null };
const RIDE: RiderView = { status: "waiting", eventTitle: "Formal", pickup: "1 Fraternity Row", name: "Sam", groupSize: 1, address: "200 Main St, Bryan, Texas", arrivedAt: null, officerPhone: "+15550100001", lastCall: false, waitMinutes: 20, carFits: true, driver: null, stopsBefore: null, car: null, carWaitsMinutes: 5 };
type Answer = { status?: number; body?: unknown };
let answers: Record<string, (body: Record<string, unknown>) => Answer>;
let calls: Array<{ path: string; body: Record<string, unknown> }>;
const asked = (path: string) => calls.filter((c) => c.path === path).map((c) => c.body);

beforeEach(() => {
  localStorage.clear();
  calls = [];
  answers = {
    open: () => ({ body: OPEN }), places: () => ({ body: { places: [{ label: "200 Main St", detail: "Bryan, Texas", address: "200 Main St, Bryan, Texas", lat: 30.67, lng: -96.37 }] } }),
    request: () => ({ status: 201, body: { asked: true } }), status: () => ({ body: RIDE }), act: () => ({ body: { status: "cancelled" } }), map: () => ({ status: 204 }),
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = url.replace("/api/rides/public/", "");
    const body = JSON.parse(String(init.body));
    calls.push({ path, body });
    const { status = 200, body: answer } = answers[path](body);
    return new Response(answer === undefined ? null : JSON.stringify(answer), { status });
  });
  window.history.replaceState(null, "", `/ride#${TOKEN}`);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const fill = async () => {
  fireEvent.change(await screen.findByLabelText("Where to?"), { target: { value: "200 main" } });
  fireEvent.click(await screen.findByRole("button", { name: /200 Main St/ }));
  fireEvent.change(screen.getByLabelText("Your first name"), { target: { value: "Sam" } });
  fireEvent.change(screen.getByLabelText("Your phone"), { target: { value: "555 010 0010" } });
};

describe("getting a ride", () => {
  it("goes from a link to a place in line with one button", async () => {
    render(<RiderApp />);
    await fill();
    expect(asked("request")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Get me home" }));
    expect(await screen.findByText("You're in line")).toBeTruthy();
    expect(screen.getByText("About 20 minutes")).toBeTruthy();
    const [sent] = asked("request");
    expect(sent).toMatchObject({ token: TOKEN, name: "Sam", phone: "555 010 0010", groupSize: 1, forSomeoneElse: false, address: "200 Main St, Bryan, Texas", lat: 30.67, lng: -96.37 });
    expect(sent.ride).toMatch(/^[\w-]{43}$/);
    expect(asked("status")[0]).toEqual({ ride: sent.ride });
  });
  it("only opening the page asks for nothing", async () => {
    render(<RiderApp />);
    await screen.findByLabelText("Where to?");
    expect(calls.map((c) => c.path)).toEqual(["open"]);
  });
  it("tapping twice asks for one ride", async () => {
    render(<RiderApp />);
    await fill();
    const button = screen.getByRole("button", { name: "Get me home" });
    fireEvent.click(button);
    fireEvent.click(button);
    await screen.findByText("You're in line");
    expect(asked("request")).toHaveLength(1);
  });
  it("takes a typed address when the map is down", async () => {
    answers.places = () => ({ body: { places: [], mapDown: true } });
    render(<RiderApp />);
    fireEvent.change(await screen.findByLabelText("Where to?"), { target: { value: "12 Elm, the blue house" } });
    expect(await screen.findByText(/The map isn't answering/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Your first name"), { target: { value: "Sam" } });
    fireEvent.change(screen.getByLabelText("Your phone"), { target: { value: "555 010 0010" } });
    fireEvent.click(screen.getByRole("button", { name: "Get me home" }));
    await screen.findByText("You're in line");
    expect(asked("request")[0]).toMatchObject({ address: "12 Elm, the blue house" });
    expect(asked("request")[0]).not.toHaveProperty("lat");
  });
  it("says what is missing instead of doing nothing", async () => {
    render(<RiderApp />);
    fireEvent.click(await screen.findByRole("button", { name: "Get me home" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Enter the address you're going to.");
    expect(asked("request")).toEqual([]);
  });
  it("too far away says so at once, with other ways home", async () => {
    answers.request = () => ({ status: 422, body: { error: "That's about 40 minutes away, and these cars go up to 15.", tooFar: true } });
    render(<RiderApp />);
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Get me home" }));
    expect((await screen.findByRole("alert")).textContent).toContain("40 minutes away");
    expect(screen.getByRole("link", { name: "Call the officer" }).getAttribute("href")).toBe("tel:+15550100001");
  });
  it("works from the code, typed any way", async () => {
    window.history.replaceState(null, "", "/ride");
    render(<RiderApp />);
    fireEvent.change(screen.getByLabelText("6-character code"), { target: { value: "abc 234" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByLabelText("Where to?");
    expect(asked("open")).toEqual([{ code: "abc 234" }]);
  });
  it("a member only gives an address", async () => {
    window.history.replaceState(null, "", "/ride#event=11111111-1111-4111-8111-111111111111");
    answers.open = () => ({ body: { ...OPEN, you: { name: "Pat Lee", phone: "+15550100003" } } });
    render(<RiderApp />);
    fireEvent.change(await screen.findByLabelText("Where to?"), { target: { value: "200 main" } });
    fireEvent.click(await screen.findByRole("button", { name: /200 Main St/ }));
    expect(screen.queryByLabelText("Your phone")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Get me home" }));
    await screen.findByText("You're in line");
    expect(asked("request")[0]).toMatchObject({ eventId: "11111111-1111-4111-8111-111111111111", name: "Pat", phone: "+15550100003" });
  });
  it("asks for a friend with the helper's phone", async () => {
    render(<RiderApp />);
    await fill();
    fireEvent.click(screen.getByLabelText("This is for someone else"));
    expect(screen.getByLabelText("Their first name")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "One more person" }));
    fireEvent.click(screen.getByRole("button", { name: "Get me home" }));
    await screen.findByText("You're in line");
    expect(asked("request")[0]).toMatchObject({ forSomeoneElse: true, groupSize: 2 });
  });
});

describe("when the answer gets lost", () => {
  const NONE: Answer = { status: 404, body: { error: "We couldn't find that ride." } };
  const lose = () => { throw new TypeError("Failed to fetch"); };
  const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const lostAfterTaken = async () => {
    answers.request = lose;
    render(<RiderApp />);
    await fill();
    tap("Get me home");
    await screen.findByText("We have your ride");
  };
  it("a ride that was taken is shown with where it goes, before anything can be edited", async () => {
    await lostAfterTaken();
    expect(screen.getByText("Going to 200 Main St, Bryan, Texas")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Get me home" })).toBeNull();
    tap("Keep this ride");
    expect(await screen.findByText("You're in line")).toBeTruthy();
    expect(asked("request")).toHaveLength(1);
  });
  it("cancelling it first lets them change the address, with a new key", async () => {
    await lostAfterTaken();
    tap("Cancel it and change something");
    const where = await screen.findByLabelText("Where to?") as HTMLInputElement;
    await waitFor(() => expect(screen.getByRole("button", { name: "Get me home" })).toBeTruthy());
    expect(where.value).toBe("200 Main St, Bryan, Texas");
    fireEvent.change(where, { target: { value: "9 Oak Ave" } });
    answers.request = () => ({ status: 201, body: {} });
    answers.status = () => ({ body: { ...RIDE, address: "9 Oak Ave" } });
    tap("Get me home");
    expect(await screen.findByText("Going to 9 Oak Ave")).toBeTruthy();
    const [first, second] = asked("request");
    expect(second).toMatchObject({ address: "9 Oak Ave" });
    expect(second.ride).not.toBe(first.ride);
    expect(asked("act")).toEqual([{ ride: first.ride, action: "cancel" }]);
  });
  it("one that never arrived goes back to the form, and an edit that finds the first one after all doesn't pass for it", async () => {
    answers.request = lose;
    answers.status = () => NONE;
    render(<RiderApp />);
    await fill();
    tap("Get me home");
    expect(await screen.findByText(/didn't reach us/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Where to?"), { target: { value: "9 Oak Ave" } });
    // The first one was only slow. The server refuses the edit under the same key.
    answers.request = () => ({ status: 409, body: { error: "You already asked for a ride.", already: true } });
    answers.status = () => ({ body: RIDE });
    tap("Get me home");
    await screen.findByText("We have your ride");
    expect(screen.getByText("Going to 200 Main St, Bryan, Texas")).toBeTruthy();
    expect(asked("request")[1].ride).toBe(asked("request")[0].ride);
  });
  it.each([["the page was closed while asking", "200 Main St, Bryan, Texas"], ["the address was typed with the map down", "12 Elm, the blue house"]])("finds the ride again after a reload when %s", async (_what, address) => {
    answers.places = () => ({ body: { places: [], mapDown: true } });
    answers.request = lose;
    answers.status = lose;
    const { unmount } = render(<RiderApp />);
    fireEvent.change(await screen.findByLabelText("Where to?"), { target: { value: address } });
    fireEvent.change(screen.getByLabelText("Your first name"), { target: { value: "Sam" } });
    fireEvent.change(screen.getByLabelText("Your phone"), { target: { value: "555 010 0010" } });
    tap("Get me home");
    await screen.findByText(/No connection yet/);
    unmount();
    answers.status = () => ({ body: { ...RIDE, address } });
    render(<RiderApp />);
    expect(await screen.findByText(`Going to ${address}`)).toBeTruthy();
    tap("Keep this ride");
    expect(await screen.findByText("You're in line")).toBeTruthy();
    expect(asked("request")).toHaveLength(1);
    expect(asked("status").every((b) => b.ride === asked("request")[0].ride)).toBe(true);
  });
  it("a plain no isn't a lost answer", async () => {
    answers.request = () => ({ status: 400, body: { error: "Enter a phone number with its area code." } });
    render(<RiderApp />);
    await fill();
    tap("Get me home");
    expect((await screen.findByRole("alert")).textContent).toContain("area code");
    expect(asked("status")).toEqual([]);
    expect(JSON.parse(localStorage.getItem("touse-ride")!).pending).toBeNull();
  });
});

describe("a helper with a ride of their own", () => {
  it("asks for a friend without a phone, and sees both rides", async () => {
    render(<RiderApp />);
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Get me home" }));
    fireEvent.click(await screen.findByRole("button", { name: "Ask for someone else too" }));
    expect((await screen.findByLabelText("Their first name") as HTMLInputElement).value).toBe("");
    fireEvent.change(screen.getByLabelText("Their first name"), { target: { value: "Kim" } });
    fireEvent.change(screen.getByLabelText("Where to?"), { target: { value: "9 Oak Ave" } });
    fireEvent.click(screen.getByRole("button", { name: "Get me home" }));
    fireEvent.click(await screen.findByRole("button", { name: "Kim", pressed: true }));
    expect(screen.getByRole("button", { name: "Sam", pressed: false })).toBeTruthy();
    const [mine, theirs] = asked("request");
    expect(theirs).toMatchObject({ forSomeoneElse: true, name: "Kim", phone: "" });
    expect(theirs.ride).not.toBe(mine.ride);
  });
});

describe("the same phone later", () => {
  it("remembers the person, and forgets them on Not you", async () => {
    const { unmount } = render(<RiderApp />);
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Get me home" }));
    await screen.findByText("You're in line");
    unmount();
    answers.status = () => ({ body: { ...RIDE, status: "dropped_off" } });
    render(<RiderApp />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask for another ride" }));
    expect(await screen.findByText(/Sam, 555 010 0010/)).toBeTruthy();
    expect((screen.getByLabelText("Where to?") as HTMLInputElement).value).toBe("200 Main St, Bryan, Texas");
    fireEvent.click(screen.getByRole("button", { name: "Not you?" }));
    expect((screen.getByLabelText("Your first name") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Where to?") as HTMLInputElement).value).toBe("");
  });
  it("comes back to an open ride without a link", async () => {
    localStorage.setItem("touse-ride", JSON.stringify({ rides: [{ ride: "r".repeat(43), name: "Sam" }] }));
    window.history.replaceState(null, "", "/ride");
    render(<RiderApp />);
    expect(await screen.findByText("You're in line")).toBeTruthy();
  });
});

describe("the status screen", () => {
  const show = async (over: Partial<RiderView>) => {
    localStorage.setItem("touse-ride", JSON.stringify({ rides: [{ ride: "r".repeat(43), name: "Sam" }] }));
    answers.status = () => ({ body: { ...RIDE, ...over } });
    render(<RiderApp />);
    await screen.findByRole("status");
  };
  const driver = { name: "Dee", car: "Blue Civic", phone: "+15550100020" };
  it.each<[string, Partial<RiderView>, string]>([
    ["no car yet", { waitMinutes: null }, "No car is driving yet. We'll keep your place."],
    ["on its way", { status: "assigned", driver }, "Dee is coming for you"], ["there", { status: "arrived", driver }, "Your car is here"],
    ["driving", { status: "picked_up", driver, stopsBefore: 1 }, "1 stop before yours"], ["home", { status: "dropped_off" }, "You're home"],
  ])("%s", async (_what, over, words) => {
    await show(over);
    expect(screen.getByText(words)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/ahead of you|in front of you|leave (early|now|sooner)/i);
  });
  it("always has the officer and 911, and the driver once there is one", async () => {
    await show({ status: "assigned", driver });
    expect(screen.getByRole("link", { name: "Call Dee" }).getAttribute("href")).toBe("tel:+15550100020");
    expect(screen.getByRole("link", { name: "Call the officer" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "911" }).getAttribute("href")).toBe("tel:911");
  });
  it("cancels after a second tap", async () => {
    await show({});
    fireEvent.click(screen.getByRole("button", { name: "Cancel ride" }));
    expect(asked("act")).toEqual([]);
    answers.status = () => ({ body: { ...RIDE, status: "cancelled" } });
    fireEvent.click(screen.getByRole("button", { name: "Yes, cancel it" }));
    expect(await screen.findByText("Ride cancelled")).toBeTruthy();
    expect(asked("act")[0]).toMatchObject({ action: "cancel" });
  });
  it("puts someone who missed the car back in line with one tap", async () => {
    await show({ status: "no_show" });
    answers.status = () => ({ body: RIDE });
    fireEvent.click(screen.getByRole("button", { name: "Get back in line" }));
    expect(await screen.findByText("You're in line")).toBeTruthy();
    expect(asked("act")[0]).toMatchObject({ action: "rejoin" });
  });
  it("says so when it can't check, and keeps the last answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show({});
    answers.status = () => { throw new TypeError("Failed to fetch"); };
    await act(async () => { await vi.advanceTimersByTimeAsync(70_000); });
    expect(screen.getByText("You're in line")).toBeTruthy();
    expect(screen.getByText(/Last checked 1 min ago/)).toBeTruthy();
  });
  it("tells a group that no car tonight is big enough", async () => {
    await show({ carFits: false, groupSize: 6, waitMinutes: null });
    expect(screen.getByText(/No car tonight has 6 seats/)).toBeTruthy();
  });
  it("shows last call without hurrying anyone", async () => {
    await show({ lastCall: true });
    expect(screen.getByText("Last call. Cars keep going until everyone who asked is home.")).toBeTruthy();
    await waitFor(() => expect(asked("status").length).toBeGreaterThan(0));
  });
});
