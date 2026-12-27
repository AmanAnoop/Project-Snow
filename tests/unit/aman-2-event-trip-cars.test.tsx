// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@/components/ui";
import { EventTripCars } from "@/components/events/event-trip-cars";

const access = vi.hoisted(() => ({ granted: [] as string[], can: (p: string) => access.granted.includes(p) }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => access }));
vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const trip = {
  drivers: [{ id: "d1", member_id: "m1", seats: 2, vehicle: "Blue Civic" }],
  riders: [{ id: "r1", member_id: "m2", driver_id: "d1" }],
  rsvps: ["m1", "m2", "m3"].map((member_id) => ({ member_id, status: "attending" })),
  members: [{ id: "m1", full_name: "Ana Reyes" }, { id: "m2", full_name: "Ben Cole" }, { id: "m3", full_name: "Cy Park" }],
};
let asked: Array<[string, string]>;
let ok: boolean;
beforeEach(() => {
  asked = []; ok = true; access.granted = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    asked.push([init?.method ?? "GET", url]);
    return ok ? new Response(JSON.stringify(trip)) : new Response("{}", { status: 500 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const show = () => render(<ConfirmProvider><EventTripCars tripId="t1" orgId="o1" /></ConfirmProvider>);

it("a member sees who drives, who rides and who has no seat, and can't change it", async () => {
  show();
  expect(await screen.findByText("Ana Reyes")).toBeTruthy();
  expect(screen.getByText(/Blue Civic/)).toBeTruthy();
  expect(screen.getByText("Cy Park")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open trip" }).getAttribute("href")).toBe("/travel/t1");
  expect(screen.queryByRole("button", { name: "Add driver" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Remove from car" })).toBeNull();
});

it("whoever runs the trip changes the cars right there, and sees the new ones", async () => {
  access.granted = ["manage_travel"];
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Remove from car" }));
  await waitFor(() => expect(asked.map(([m, u]) => `${m} ${u.split("?")[0]}`)).toEqual(["GET /api/greek/travel/t1", "POST /api/greek/travel/t1/seating", "GET /api/greek/travel/t1"]));
});

it("says so when it can't load, and never as nobody driving", async () => {
  ok = false;
  show();
  expect(await screen.findByText("The cars didn't load")).toBeTruthy();
  expect(screen.queryByText("No drivers yet")).toBeNull();
  ok = true;
  fireEvent.click(screen.getByRole("button", { name: /try again/i }));
  expect(await screen.findByText("Ana Reyes")).toBeTruthy();
});
