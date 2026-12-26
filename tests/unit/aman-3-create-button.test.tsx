// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
const granted = new Set<string>();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/dashboard" }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: (p: string) => granted.has(p) }) }));
vi.mock("@/hooks/use-unread-notifications", () => ({ useUnreadNotifications: () => ({ count: 0 }) }));

import { BottomNav } from "@/components/layout/bottom-nav";
import { createOptionsFor } from "@/lib/sidebar-create";

beforeEach(() => {
  push.mockReset();
  granted.clear();
});
afterEach(() => cleanup());

describe("createOptionsFor", () => {
  it("offers a plain member only what every member can make", () => {
    expect(createOptionsFor("fraternity", () => false).map((o) => o.kind)).toEqual(["message", "task", "reimbursement"]);
  });

  it("adds events and charges for the officers allowed to make them", () => {
    const can = (p: string) => p === "manage_events" || p === "manage_payments";
    expect(createOptionsFor("fraternity", can).map((o) => o.kind)).toEqual(["event", "charge", "message", "task", "reimbursement"]);
    expect(createOptionsFor("fraternity", (p) => p === "manage_events").map((o) => o.kind)).not.toContain("charge");
  });
});

describe("Create in the bottom bar", () => {
  it("is not there while the short_menu switch is off", () => {
    render(<BottomNav orgType="fraternity" onMore={() => {}} />);
    expect(screen.queryByRole("button", { name: /create/i })).toBeNull();
    expect(screen.getAllByRole("link")).toHaveLength(5);
  });

  it("sits in the middle of the bar when the switch is on", () => {
    render(<BottomNav orgType="fraternity" onMore={() => {}} createOn />);
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const labels = Array.from(nav.children).map((el) => el.textContent);
    expect(labels.slice(0, 3)).toEqual(["Home", "Events", "Create"]);
  });

  it("shows a plain member only message, task and reimbursement", async () => {
    render(<BottomNav orgType="fraternity" onMore={() => {}} createOn />);
    fireEvent.click(screen.getByRole("button", { name: /create/i }));
    await screen.findByText("What do you want to make?", { selector: "h3" });
    const group = document.querySelector('[role="group"][aria-label="What do you want to make?"]');
    const choices = Array.from(group?.querySelectorAll("button") ?? []).map((b) => b.querySelector("span")?.textContent);
    expect(choices).toEqual(["Message", "Task", "Reimbursement"]);
  });

  it("opens the fast New event page for an officer who picks Event", async () => {
    granted.add("manage_events");
    render(<BottomNav orgType="fraternity" onMore={() => {}} createOn />);
    fireEvent.click(screen.getByRole("button", { name: /create/i }));
    // A tap this soon after opening is the rest of the first tap, so wait it out.
    await new Promise((r) => setTimeout(r, 350));
    fireEvent.click(await screen.findByRole("button", { name: /^Event/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/events/new"));
  });

  it("opens the charge form for a treasurer who picks Charge", async () => {
    granted.add("manage_payments");
    render(<BottomNav orgType="fraternity" onMore={() => {}} createOn />);
    fireEvent.click(screen.getByRole("button", { name: /create/i }));
    await new Promise((r) => setTimeout(r, 350));
    fireEvent.click(await screen.findByRole("button", { name: /^Charge/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/payments?new=1"));
  });
});
