// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgId: "o1" }) }));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
import { RideSettingsPage } from "@/components/rides/ride-settings";
import { RideChecklistLink } from "@/components/rides/ride-card";
import { DEFAULT_RIDE_SETTINGS, isLastCall, RIDE_SETTING_RANGE } from "@/lib/rides/settings";

let sent: object[], refuse: string | null;
beforeEach(() => { sent = []; refuse = null; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const open = async (points = true) => {
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    if (init?.method !== "PATCH") return Response.json({ settings: DEFAULT_RIDE_SETTINGS, points });
    sent.push(JSON.parse(String(init.body)));
    return refuse ? Response.json({ error: refuse }, { status: 403 }) : Response.json({ settings: DEFAULT_RIDE_SETTINGS });
  });
  render(<RideSettingsPage />);
  await screen.findByText("For riders");
};

it("reads as sentences, and a tap saves only that number", async () => {
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Wait at the pickup: 5 minutes. Change" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "10 minutes" })); });
  expect(sent).toEqual([{ orgId: "o1", changes: { noShowMinutes: 10 } }]);
  expect(await screen.findByText("Saved")).toBeTruthy();
});
it("goes back and says why when it wasn't saved", async () => {
  await open();
  refuse = "Only someone who manages points can change how many a driver gets.";
  fireEvent.click(screen.getByRole("button", { name: "Points for driving: 10 points. Change" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "20 points" })); });
  await waitFor(() => expect(screen.getByText(refuse!)).toBeTruthy());
  expect(screen.getByRole("button", { name: "Points for driving: 10 points. Change" })).toBeTruthy();
});
it("says how much longer roads are in percent, and saves the number the matching uses", async () => {
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Extra for roads without a map: 30 percent. Change" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "50 percent" })); });
  expect(sent).toEqual([{ orgId: "o1", changes: { fallbackRoadFactor: 1.5 } }]);
  expect(screen.getByRole("button", { name: "Extra for roads without a map: 50 percent. Change" })).toBeTruthy();
});
it("lets a chapter choose when last call starts", async () => {
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Start of last call: 30 minutes. Change" }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "45 minutes" })); });
  expect(sent).toEqual([{ orgId: "o1", changes: { lastCallBeforeEndMinutes: 45 } }]);
});
it("last call goes by the officer first, then by the chapter's number", () => {
  const now = Date.parse("2027-01-10T05:00:00Z"), ends_at = "2027-01-10T05:40:00Z";
  const at = (lastCallBeforeEndMinutes: number) => ({ ...DEFAULT_RIDE_SETTINGS, lastCallBeforeEndMinutes });
  expect([30, 45, 0].map((n) => isLastCall({ last_call_at: null, ends_at }, at(n), now))).toEqual([false, true, false]);
  expect(isLastCall({ last_call_at: "2027-01-10T04:00:00Z", ends_at }, at(0), now)).toBe(true);
});
it("doesn't offer the points to someone who can't set them", async () => {
  await open(false);
  expect((screen.getByRole("button", { name: /^Points for driving/ }) as HTMLButtonElement).disabled).toBe(true);
});
it("the database has the same limits, and every usual number is within them", () => {
  const sql = readFileSync("supabase/migrations/350_ride_checklist_and_settings.sql", "utf8");
  expect(JSON.parse(/v_limits constant jsonb := '([^']+)'/.exec(sql)![1])).toEqual(RIDE_SETTING_RANGE);
  for (const [key, [least, most]] of Object.entries(RIDE_SETTING_RANGE)) {
    const usual = DEFAULT_RIDE_SETTINGS[key as keyof typeof DEFAULT_RIDE_SETTINGS];
    expect([key, usual >= least && usual <= most]).toEqual([key, true]);
  }
});
it.each([[{ on: false, arranged: false, manage: true }, "Turn on Safe Rides to tick this"], [{ on: true, arranged: false, manage: true }, "Approve a Safe Rides driver to tick this"], [{ on: true, arranged: true, manage: true }, null], [{ on: false, arranged: false, manage: false }, null]])("the checklist says what ticks it: %o", async (summary, words) => {
  let asked = 0;
  vi.stubGlobal("fetch", async () => { asked += 1; return Response.json({ drivers: 0, ...summary }); });
  const { container } = render(<RideChecklistLink eventId="e1" />);
  await waitFor(() => expect(asked).toBe(1));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  expect(container.textContent).toBe(words ?? "");
});
