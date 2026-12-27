// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: toast }));
vi.mock("next/link", () => ({ default: ({ children, ...p }: { children: React.ReactNode; href: string }) => <a {...p}>{children}</a> }));
let scan: ((result: { getText: () => string } | undefined) => void) | null = null;
vi.mock("@zxing/browser", () => ({ BrowserQRCodeReader: class { async decodeFromConstraints(_c: unknown, _v: unknown, cb: typeof scan) { scan = cb; return { stop: () => {} }; } } }));
import { ConfirmProvider } from "@/components/ui";
import { PartyDoor } from "@/components/party/party-door";
import { answerFor, fillOf, notDone, type DoorPerson, type DoorResult, type DoorStep } from "@/lib/party/door";

const TOKEN = "a".repeat(43), PASS = `https://t.test/g/${TOKEN}`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let counts: { inside: number; capacity: number | null; members: number; guests: number; recruits: number };
let keeps: boolean;
let people: DoorPerson[];
let answer: (step: DoorStep) => Response | Promise<Response>;
let steps: DoorStep[];
const saved = (step: DoorStep, over: Partial<DoorResult> = {}) => json({ result: "in", kind: "guest", id: "g1", name: "Sam", log_id: "l1", ...counts, inside: counts.inside + 1, ...over });
beforeEach(() => {
  localStorage.clear();
  counts = { inside: 10, capacity: 150, members: 6, guests: 4, recruits: 0 };
  keeps = false;
  people = [{ kind: "guest", id: "g1", name: "Sam", stands: "new", with: "Alex Host" }, { kind: "member", id: "m1", name: "Blake", stands: "inside", with: null }];
  steps = []; scan = null; answer = (s) => saved(s);
  for (const f of [toast, toast.success, toast.error]) f.mockClear();
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn() } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") { const step = JSON.parse(String(init.body)); steps.push(step); return answer(step); }
    if (url.includes("/notes")) return json({ notes: [{ name: "Sam Jones", reason: "Private reason", onlyName: true }] });
    return json(url.includes("only=count") ? counts : { event: "Mixer", keeps_list: keeps, counts, people });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const show = async (byName = true) => {
  const view = render(<ConfirmProvider><PartyDoor eventId="e1" orgId="o1" userId="u1" /></ConfirmProvider>);
  await screen.findByText("Mixer");
  if (byName) fireEvent.click(screen.getByRole("button", { name: "By name" }));
  return view;
};
const find = (name: string) => fireEvent.change(screen.getByRole("searchbox"), { target: { value: name } });
const inside = () => screen.getByText(/^inside/).previousSibling?.textContent;

describe("by name", () => {
  it("lets someone in with one tap, counts what the server says, and can take it back", async () => {
    await show();
    find("sam");
    fireEvent.click(screen.getByRole("button", { name: "Let Sam in" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Sam is in"));
    expect(inside()).toBe("11");
    expect(steps).toEqual([{ action: "admit", kind: "guest", id: "g1", clientKey: expect.any(String) }]);
    answer = () => json({ result: "undone", log_id: "l2", ...counts });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(inside()).toBe("10"));
    expect(steps[1]).toMatchObject({ action: "undo", logId: "l1" });
  });
  it("marks only that an ID was checked, in one tap after someone came in", async () => {
    await show();
    find("sam");
    fireEvent.click(screen.getByRole("button", { name: "Let Sam in" }));
    const mark = await screen.findByRole("button", { name: "ID checked" });
    answer = () => json({ result: "id_checked", log_id: "l1", ...counts, inside: 11 });
    fireEvent.click(mark);
    await waitFor(() => expect(screen.queryByRole("button", { name: "ID checked" })).toBeNull());
    expect(steps[1]).toEqual({ action: "id_checked", logId: "l1", clientKey: expect.any(String) });
  });
  it("a double tap is one step", async () => {
    let finish = (_: Response) => {};
    answer = () => new Promise<Response>((done) => { finish = done; });
    await show();
    find("sam");
    const button = screen.getByRole("button", { name: "Let Sam in" });
    fireEvent.click(button); fireEvent.click(button);
    expect(steps).toHaveLength(1);
    await act(async () => finish(saved(steps[0])));
  });
  it("one tap for leaving, and finds a guest by who invited them", async () => {
    answer = () => json({ result: "left", kind: "member", id: "m1", name: "Blake", log_id: "l3", ...counts, inside: 9 });
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Blake is leaving" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Blake left"));
    expect(inside()).toBe("9");
    find("alex");
    expect(screen.getByText("Guest of Alex Host")).toBeTruthy();
  });
  it("turning someone away needs a reason", async () => {
    answer = () => json({ result: "turned_away", kind: "guest", id: "g1", name: "Sam", log_id: "l4", ...counts });
    await show();
    find("sam");
    fireEvent.click(screen.getByRole("button", { name: "Turn Sam away" }));
    const box = await screen.findByRole("dialog");
    fireEvent.click(within(box).getByRole("button", { name: "Turn away" }));
    expect(steps).toEqual([]);
    fireEvent.change(within(box).getByLabelText("Why"), { target: { value: "No ID" } });
    fireEvent.click(within(box).getByRole("button", { name: "Turn away" }));
    await waitFor(() => expect(steps).toMatchObject([{ action: "turn_away", reason: "No ID" }]));
  });
});

describe("weak signal", () => {
  it("says not saved yet, keeps it in sight, doesn't count it, and sends the same step again by itself", async () => {
    answer = () => { throw new TypeError("offline"); };
    await show();
    find("sam");
    fireEvent.click(screen.getByRole("button", { name: "Let Sam in" }));
    const waiting = await screen.findByRole("region", { name: "Not saved yet" });
    expect(within(waiting).getByText("Let in: Sam")).toBeTruthy();
    expect(inside()).toBe("10");
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByText(/No connection/)).toBeTruthy();
    answer = (s) => saved(s);
    fireEvent(window, new Event("online"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Not saved yet" })).toBeNull());
    expect(new Set(steps.map((s) => s.clientKey)).size).toBe(1);
    expect(inside()).toBe("11");
  });
  it("a step the server refuses later stays in sight, with why", async () => {
    answer = () => { throw new TypeError("offline"); };
    await show();
    find("sam");
    fireEvent.click(screen.getByRole("button", { name: "Let Sam in" }));
    await screen.findByRole("region", { name: "Not saved yet" });
    answer = () => json({ result: "full", kind: "guest", id: "g1", name: "Sam", ...counts, inside: 150 });
    fireEvent(window, new Event("online"));
    expect(await screen.findByText("Full. Wait until someone leaves.")).toBeTruthy();
    expect(inside()).toBe("150");
  });
});

describe("full", () => {
  it("warns at 90%, says full, and only whoever keeps the list can go past it, with a reason", async () => {
    counts = { ...counts, inside: 135 };
    keeps = true;
    await show();
    expect(screen.getByText("Nearly full")).toBeTruthy();
    answer = (s) => ("override" in s && s.override ? saved(s) : json({ result: "full", kind: "guest", id: "g1", name: "Sam", ...counts, inside: 150 }));
    find("sam");
    fireEvent.click(screen.getByRole("button", { name: "Let Sam in" }));
    const box = await screen.findByRole("dialog", { name: "Full: Sam" });
    expect(screen.getByText("Full")).toBeTruthy();
    fireEvent.click(within(box).getByRole("button", { name: "Let in" }));
    expect(within(box).getByRole("alert").textContent).toBe("Say why, in a few words.");
    fireEvent.change(within(box).getByLabelText("Why"), { target: { value: "Bartender" } });
    fireEvent.click(within(box).getByRole("button", { name: "Let in" }));
    await waitFor(() => expect(steps.at(-1)).toMatchObject({ override: "Bartender" }));
    expect(steps[0].clientKey).not.toBe(steps[1].clientKey);
  });
  it("a helper is told who to ask", async () => {
    answer = () => json({ result: "ask_officer", kind: "guest", id: "g1", name: "Sam", ...counts });
    await show();
    find("sam");
    fireEvent.click(screen.getByRole("button", { name: "Let Sam in" }));
    const box = await screen.findByRole("dialog");
    expect(within(box).getByText(/Ask someone who keeps the guest list/)).toBeTruthy();
    expect(within(box).queryByRole("button", { name: "Let in" })).toBeNull();
    expect(document.body.textContent).not.toContain("Private reason");
  });
  it("the officer who is asked sees why, and that only the name is the same", async () => {
    keeps = true;
    answer = () => json({ result: "ask_officer", kind: "guest", id: "g1", name: "Sam", ...counts });
    await show();
    find("sam");
    fireEvent.click(screen.getByRole("button", { name: "Let Sam in" }));
    expect(await screen.findByText("Only the name is the same: Sam Jones")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Turn away" })).toBeTruthy();
  });
});

describe("scanning", () => {
  const read = async (code: string) => { await waitFor(() => expect(scan).not.toBeNull()); await act(async () => { scan!({ getText: () => code }); }); };
  it("a pass gives a green word", async () => {
    await show(false);
    await read(PASS);
    expect(await screen.findByText("Checked in")).toBeTruthy();
    expect(steps).toMatchObject([{ action: "pass", token: TOKEN }]);
  });
  it.each([["used", "Pass already used"], ["host_outside", "Host not inside"], ["full", "Full"]])("%s is a yellow wait, not a green or a no", async (result, title) => {
    answer = () => json({ result, kind: "guest", id: "g1", name: "Sam", ...counts });
    await show(false);
    await read(PASS);
    expect((await screen.findByText(title)).closest("[role=alert]")?.className).toContain("yellow");
    expect(screen.queryByText("Checked in")).toBeNull();
  });
  it("no answer is never green, and waits in the list", async () => {
    answer = () => { throw new TypeError("offline"); };
    await show(false);
    await read(PASS);
    expect(await screen.findByText("Not saved yet")).toBeTruthy();
    expect(screen.getByText("Let in: A guest's pass")).toBeTruthy();
  });
  it("anything else is sent nowhere", async () => {
    await show(false);
    await read("hello");
    expect(await screen.findByText(/isn't a pass or a ticket/)).toBeTruthy();
    expect(steps).toEqual([]);
  });
});

it("the words for each answer", () => {
  const r = (result: string, over: Partial<DoorResult> = {}) => ({ result, ...counts, ...over }) as DoorResult;
  expect(["in", "already", "full", "turned_away", "not_on_list", "event_over", "something new"].map((x) => answerFor(r(x)).state)).toEqual(["in", "already", "hold", "hold", "refused", "refused", "refused"]);
  const admit = { action: "admit" } as DoorStep, leave = { action: "leave" } as DoorStep;
  expect([notDone(admit, r("already")), notDone(leave, r("not_inside")), notDone(admit, r("in"))]).toEqual([null, null, null]);
  expect(notDone(admit, r("turned_away"))).toMatch(/Turned away earlier/);
  expect([[134, 150], [135, 150], [150, 150], [900, null]].map(([a, c]) => fillOf({ inside: a!, capacity: c }))).toEqual(["open", "nearly", "full", "open"]);
});

it("is readable with a screen reader", async () => {
  await show();
  const { violations } = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
  expect(violations.map((v) => v.id)).toEqual([]);
});
