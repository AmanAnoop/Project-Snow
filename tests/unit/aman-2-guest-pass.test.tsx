// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GuestPass } from "@/components/party/guest-pass";
import { readPassCode, type PassView } from "@/lib/party/code";

const TOKEN = "a".repeat(43);
const ready: PassView = { state: "ready", rides: true, guest: "Sam", host: "Alex", event: "Mixer", startsAt: "2027-01-10T03:00:00Z", endsAt: null, place: "The house", timeZone: "America/Chicago" };
let answers: Record<string, () => Response>;
let sent: Array<[string, unknown]>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const go = vi.fn();
beforeEach(() => {
  sent = [];
  go.mockReset();
  answers = { "/api/party/pass": () => json(ready), "/api/party/pass/home": () => json({ href: "/ride#secret" }) };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => { sent.push([url, JSON.parse(String(init.body))]); return answers[url](); }));
  vi.stubGlobal("location", { ...window.location, origin: "https://t.test", assign: go });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const show = () => render(<main><GuestPass token={TOKEN} /></main>);

it("shows the code for the door, who it is for and the event", async () => {
  const { container } = show();
  expect(await screen.findByText("Sam")).toBeTruthy();
  expect(screen.getByRole("heading", { level: 1, name: "Mixer" })).toBeTruthy();
  expect(container.querySelector("svg title")?.textContent).toBe("Your pass for the door");
  expect(sent[0]).toEqual(["/api/party/pass", { token: TOKEN }]);
  const { violations } = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(violations.map((v) => v.id)).toEqual([]);
});

it.each([["inside", "You're in"], ["left", "You've left"], ["turned_away", "Talk to your host"], ["removed", "This pass no longer works"], ["over", "The event is over"], ["cancelled", "The event was cancelled"]] as const)(
  "someone who is %s sees no code, and can still get home", async (state, title) => {
    answers["/api/party/pass"] = () => json(["removed", "over", "cancelled"].includes(state) ? { state, rides: true } : { ...ready, state });
    const { container } = show();
    expect(await screen.findByText(title)).toBeTruthy();
    expect(container.querySelector("svg title")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Get me home" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("/ride#secret"));
  });

it("the way home opens even when the link can't be made", async () => {
  answers["/api/party/pass/home"] = () => json({ error: "x" }, 500);
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Get me home" }));
  await waitFor(() => expect(go).toHaveBeenCalledWith("/ride"));
});

it("offers no ride when Safe Rides isn't open", async () => {
  answers["/api/party/pass"] = () => json({ ...ready, rides: false });
  show();
  await screen.findByText("Sam");
  expect(screen.queryByRole("button", { name: "Get me home" })).toBeNull();
});

it("says so when the pass doesn't work, and can try again", async () => {
  answers["/api/party/pass"] = () => json({ error: "This pass doesn't work." }, 404);
  show();
  expect(await screen.findByText("This pass doesn't work.")).toBeTruthy();
  answers["/api/party/pass"] = () => json(ready);
  fireEvent.click(screen.getByRole("button", { name: /try again/i }));
  expect(await screen.findByText("Sam")).toBeTruthy();
});

it("reads a scanned pass as a link or as its last part, and nothing else", () => {
  expect([`https://touse.test/g/${TOKEN}`, ` ${TOKEN} `, `https://touse.test/g/${TOKEN}?x=1`].map(readPassCode)).toEqual([TOKEN, TOKEN, TOKEN]);
  expect(["", "hello", `https://touse.test/ride/${TOKEN}`, `${TOKEN}b`, `https://touse.test/g/${TOKEN}/more`].map(readPassCode)).toEqual([null, null, null, null, null]);
});
