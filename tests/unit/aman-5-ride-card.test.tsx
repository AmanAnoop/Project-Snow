// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RideCard } from "@/components/rides/ride-card";

let asked: string[];
const open = async (answer: object, status = 200) => {
  asked = [];
  vi.stubGlobal("fetch", async (url: string) => { asked.push(url); return Response.json(answer, { status }); });
  const view = render(<RideCard eventId="e1" />);
  await waitFor(() => expect(asked).toEqual(["/api/rides/events/e1/summary"]));
  await new Promise((r) => setTimeout(r, 0));
  return view;
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const links = () => screen.queryAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")]);

it("offers a member a ride, or to drive", async () => {
  await open({ on: true, drivers: 2, arranged: true, manage: false });
  await screen.findByText(/No reason needed/);
  expect(links()).toEqual([["Get a ride", "/ride#event=e1"], ["Drive", "/rides/e1/drive"]]);
});
it("tells an officer what is missing", async () => {
  await open({ on: true, drivers: 0, arranged: false, manage: true });
  await screen.findByText(/no driver is approved yet/);
  cleanup();
  await open({ on: false, drivers: 0, arranged: false, manage: true });
  await screen.findByText("Turn on rides");
  expect(links()).toEqual([["Turn on rides", "/rides/e1"]]);
});
it.each([["rides are off for a member", { on: false, drivers: 0, arranged: false, manage: false }, 200], ["the feature is off", { error: "x" }, 403], ["it can't be read", { error: "x" }, 500]])("takes no space when %s", async (_what, answer, status) => {
  const { container } = await open(answer, status);
  expect(container.innerHTML).toBe("");
});
