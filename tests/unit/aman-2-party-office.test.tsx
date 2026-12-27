// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: toast }));
vi.mock("next/link", () => ({ default: ({ children, ...p }: { children: React.ReactNode; href: string }) => <a {...p}>{children}</a> }));
import { ConfirmProvider } from "@/components/ui";
import { PartyOffice, type PartyReady, type PartyReport } from "@/components/party/party-office";

const later = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
let ready: PartyReady, report: PartyReport, blocks: object[], ok: boolean;
let sent: Array<{ url: string; method: string; body: Record<string, unknown> | null }>;
beforeEach(() => {
  ready = { event: "Mixer", starts_at: later(1), ends_at: later(5), time_zone: "America/Chicago", keeps_list: true, settings: null, guests: 0, door: [], monitors: [], shifts: false, risk_open: true, counts: { inside: 0, capacity: null, members: 0, guests: 0, recruits: 0 } };
  report = { first_in: null, last_step: null, people: 0, members: 0, guests: 0, recruits: 0, entries: 0, exits: 0, ids_checked: 0, peak: null, refusals: [], let_in_anyway: [], staff: [], incidents: 0 };
  blocks = []; ok = true; sent = [];
  toast.success.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") { sent.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null }); return new Response("{}"); }
    if (!ok) return new Response("{}", { status: 500 });
    return new Response(JSON.stringify(url.includes("/blocks") ? blocks : { ready, report }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const show = () => render(<ConfirmProvider><main><PartyOffice eventId="e1" orgId="o1" /></main></ConfirmProvider>);

describe("before", () => {
  it("says what is missing, and each thing opens its fix", async () => {
    show();
    expect(await screen.findByText("4 things left before you open")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set the rules" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set the number" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Name someone" }).getAttribute("href")).toBe("/events/e1");
    expect(screen.getByRole("link", { name: "Open the checklist" }).getAttribute("href")).toBe("/events/e1?tab=plan");
    // No shifts feature yet, so it isn't called missing.
    expect(screen.queryByText(/sober monitor/i)).toBeNull();
  });
  it("is ready when all is set", async () => {
    Object.assign(ready, { settings: { guests_per_member: 2, who_may_bring: "members", closes_at: null, capacity: 150, host_inside_first: false }, guests: 40, door: ["Ana"], risk_open: false });
    show();
    expect(await screen.findByText("Ready to open")).toBeTruthy();
    expect(screen.getByText("40 on the guest list, up to 2 for each member")).toBeTruthy();
    const { violations } = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(violations.map((v) => v.id)).toEqual([]);
  });
});

it("during: who is inside, the staff, and an incident report in one tap", async () => {
  Object.assign(ready, { door: ["Ana"], counts: { inside: 87, capacity: 150, members: 40, guests: 45, recruits: 2 } });
  report.entries = 90;
  show();
  expect(await screen.findByText("87")).toBeTruthy();
  expect(screen.getByText("On the door: Ana")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Report an incident" }));
  fireEvent.change(screen.getByLabelText("What happened"), { target: { value: "Someone fell" } });
  fireEvent.click(screen.getByRole("button", { name: "Send report" }));
  await waitFor(() => expect(sent).toMatchObject([{ url: "/api/incidents", body: { eventId: "e1", description: "Someone fell" } }]));
});

it("after: the report, ready to print, without the door's buttons", async () => {
  Object.assign(ready, { starts_at: later(-8), ends_at: later(-3) });
  Object.assign(report, { entries: 90, people: 88, members: 40, guests: 46, recruits: 2, peak: { inside: 71, at: "2027-01-10T05:30:00Z" }, refusals: [{ who: "Guest 4", why: "No ID", at: "2027-01-10T04:00:00Z", by: "Ana" }], staff: [{ name: "Ana", steps: 90 }], incidents: null });
  show();
  expect(await screen.findByRole("heading", { level: 1, name: "How the night went" })).toBeTruthy();
  expect(screen.getByText("71 at 11:30 PM")).toBeTruthy();
  expect(screen.getByText("Guest 4").parentElement?.textContent).toMatch(/No ID.*Ana/);
  expect(screen.getByRole("button", { name: "Print" })).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Open the door" })).toBeNull();
  // Someone who can't read incident reports isn't shown a number.
  expect(screen.queryByText("Incident reports")).toBeNull();
});

describe("the private list", () => {
  it("needs a name, a reason and a date, and says it never refuses", async () => {
    show();
    expect(await screen.findByText(/never turns anyone away by itself/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add someone" }));
    const box = await screen.findByRole("dialog");
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    expect(within(box).getByRole("alert").textContent).toMatch(/A name, a reason and a review date/);
    fireEvent.change(within(box).getByLabelText("Name"), { target: { value: "Sam Jones" } });
    fireEvent.change(within(box).getByLabelText("Why, for the officer who is asked"), { target: { value: "Fight in October" } });
    fireEvent.click(within(box).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toMatchObject([{ method: "POST", body: { orgId: "o1", name: "Sam Jones", reason: "Fight in October", reviewOn: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) } }]));
  });
  it("says when an entry has to be looked at again, and isn't there for someone who doesn't keep the list", async () => {
    blocks = [{ id: "b1", name: "Sam Jones", email: null, phone: null, reason: "x", review_on: "2020-01-01" }];
    show();
    expect(await screen.findByText(/The door has stopped asking/)).toBeTruthy();
    cleanup();
    ready.keeps_list = false;
    show();
    await screen.findByText("Inside now");
    expect(screen.queryByText("Ask an officer about")).toBeNull();
    expect(screen.queryByRole("button", { name: "Set the rules" })).toBeNull();
  });
});

it("says so when it can't load, instead of nobody inside", async () => {
  ok = false;
  show();
  expect(await screen.findByText(/didn't load/)).toBeTruthy();
  expect(screen.queryByText("Inside now")).toBeNull();
});
