// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: toast }));
import { GuestJoin } from "@/components/party/guest-join";
import { MyGuests } from "@/components/party/my-guests";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let data: { guests: object[]; settings: Record<string, unknown>; keepsList: boolean };
let calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }>;
let refuse: string | null;
const share = vi.fn(async (_: object) => {});
let now = 1_000_000;
beforeEach(() => {
  vi.spyOn(Date, "now").mockImplementation(() => now);
  data = { guests: [{ id: "g1", name: "Sam", status: "invited" }, { id: "g2", name: "Pat", status: "inside" }, { id: "g3", name: "Kim", status: "invited" }], settings: { guests_per_member: 5, who_may_bring: "members", closes_at: null, capacity: null, host_inside_first: false }, keepsList: false };
  calls = []; refuse = null; share.mockClear(); toast.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET", body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ url, method, body });
    if (method === "GET") return json(data);
    if (refuse) return json({ error: refuse }, 403);
    return json(url.endsWith("/pass") ? { url: "https://t.test/g/x" } : method === "PUT" ? { url: "https://t.test/g/join/y" } : { ok: true });
  }));
  Object.defineProperty(navigator, "share", { configurable: true, value: share });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const show = () => render(<main><MyGuests eventId="e1" eventTitle="Mixer" /></main>);
const writes = () => calls.filter((c) => c.method !== "GET");

describe("my guests", () => {
  it("shows how many of my guests are on the list, and shares a pass or one link", async () => {
    show();
    expect(await screen.findByText("3 of 5 guests")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send Sam's pass" }));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ title: "Sam's pass for Mixer", url: "https://t.test/g/x" }));
    fireEvent.click(screen.getByRole("button", { name: "Share one link" }));
    await waitFor(() => expect(share).toHaveBeenLastCalledWith({ title: "Join me at Mixer", url: "https://t.test/g/join/y" }));
    const { violations } = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false }, "page-has-heading-one": { enabled: false } } });
    expect(violations.map((v) => v.id)).toEqual([]);
  });
  it("someone inside can't be taken off from here", async () => {
    show();
    await screen.findByText("Pat");
    expect(screen.queryByRole("button", { name: "Take Pat off your list" })).toBeNull();
  });
  it("adds by name, and a retry is the same guest", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Add a guest" }));
    fireEvent.change(screen.getByLabelText("Guest's name"), { target: { value: " Lee " } });
    refuse = "You can bring 3 guest(s) to this event.";
    fireEvent.click(screen.getByRole("button", { name: "Add to the list" }));
    expect(await screen.findByText(refuse)).toBeTruthy();
    refuse = null; now += 1000;
    fireEvent.click(screen.getByRole("button", { name: "Add to the list" }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[0].body).toEqual({ id: expect.any(String), name: "Lee" });
    expect(writes()[1].body).toEqual(writes()[0].body);
  });
  it("takes someone off only once it is saved", async () => {
    show();
    refuse = "Not now.";
    fireEvent.click(await screen.findByRole("button", { name: "Take Kim off your list" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Not now."));
    expect(screen.getByText("Kim")).toBeTruthy();
    refuse = null;
    fireEvent.click(screen.getByRole("button", { name: "Take Kim off your list" }));
    await waitFor(() => expect(screen.queryByText("Kim")).toBeNull());
    expect(writes().at(-1)!.body).toEqual({ guestId: "g3", back: false });
  });
  it.each([[{ closes_at: new Date(500_000).toISOString() }, "The guest list has closed."], [{ who_may_bring: "nobody" }, "This event has no guests."]])("says why nobody can be added: %j", async (settings, words) => {
    data = { ...data, settings: { ...data.settings, ...settings }, keepsList: true };
    show();
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a guest" })).toBeNull();
    expect(screen.getByRole("button", { name: "Guest rules" })).toBeTruthy();
  });
  it("only whoever keeps the list changes the rules, and a wrong number isn't sent", async () => {
    show();
    await screen.findByText("3 of 5 guests");
    expect(screen.queryByRole("button", { name: "Guest rules" })).toBeNull();
    cleanup();
    data = { ...data, keepsList: true };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Guest rules" }));
    fireEvent.change(screen.getByLabelText("Guests for each member"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert").textContent).toMatch(/0 to 20/);
    fireEvent.change(screen.getByLabelText("Guests for each member"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(/How many people fit/), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes()).toEqual([{ url: "/api/party/events/e1/settings", method: "PUT", body: { guestsPerMember: 2, whoMayBring: "members", closesAt: null, capacity: 150, hostInsideFirst: false } }]));
  });
  it("says so when it can't load, instead of no guests", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    show();
    expect(await screen.findByText("Your guests didn't load")).toBeTruthy();
  });
});

describe("a host's link", () => {
  it("adds the guest once, however often the form is sent, and opens their pass", async () => {
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, replace });
    let lost = true;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push({ url: "", method: "POST", body: body.join ?? null });
      if (!body.join) return json({ event: "Mixer", startsAt: "2027-01-10T03:00:00Z", timeZone: "America/Chicago", host: "Alex" });
      if (lost) { lost = false; throw new TypeError("offline"); }
      return json({ pass: "/g/abc" });
    }));
    render(<GuestJoin token={"a".repeat(43)} />);
    expect(await screen.findByText(/Alex invited you/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Get my pass" }));
    expect(screen.getByRole("alert").textContent).toBe("Type your name.");
    fireEvent.change(screen.getByLabelText("Your name, as on your ID"), { target: { value: "Sam" } });
    fireEvent.click(screen.getByRole("button", { name: "Get my pass" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/connection/);
    fireEvent.click(screen.getByRole("button", { name: "Get my pass" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/g/abc"));
    const sent = calls.filter((c) => c.body);
    expect(sent).toHaveLength(2);
    expect(sent[0].body!.id).toBe(sent[1].body!.id);
  });
});
