// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
const granted = new Set<string>();
const access = { loading: false };
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/dashboard" }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: (p: string) => granted.has(p), loading: access.loading }) }));
vi.mock("@/hooks/use-unread-notifications", () => ({ useUnreadNotifications: () => ({ count: 0 }) }));

import { BottomNav } from "@/components/layout/bottom-nav";
import { CreateAccessProvider, CreateButton } from "@/components/layout/create-button";
import { createOptionsFor } from "@/lib/sidebar-create";

beforeEach(() => {
  push.mockReset();
  granted.clear();
  access.loading = false;
});
afterEach(() => cleanup());

function bar(flags: Record<string, boolean> = {}) {
  return render(
    <CreateAccessProvider orgType="fraternity" featureFlags={flags}>
      <BottomNav orgType="fraternity" onMore={() => {}} createOn />
    </CreateAccessProvider>,
  );
}

function choices() {
  const group = document.querySelector('[role="group"][aria-label="What do you want to make?"]');
  return Array.from(group?.querySelectorAll("button") ?? []);
}

async function openSheet() {
  fireEvent.click(screen.getByRole("button", { name: /create/i }));
  await screen.findByText("What do you want to make?", { selector: "h3" });
}

describe("createOptionsFor", () => {
  it("offers a plain member only what every member can make", () => {
    expect(createOptionsFor("fraternity", () => false).map((o) => o.kind)).toEqual(["message", "task", "reimbursement"]);
  });

  it("adds events and charges for the officers allowed to make them", () => {
    const can = (p: string) => p === "manage_events" || p === "manage_payments";
    expect(createOptionsFor("fraternity", can).map((o) => o.kind)).toEqual(["event", "charge", "message", "task", "reimbursement"]);
    expect(createOptionsFor("fraternity", (p) => p === "manage_events").map((o) => o.kind)).not.toContain("charge");
  });

  it("offers no Charge while payments are switched off for the platform", () => {
    expect(createOptionsFor("fraternity", () => true, { stripe_payments: false }).map((o) => o.kind)).not.toContain("charge");
    expect(createOptionsFor("fraternity", () => true, { stripe_payments: true }).map((o) => o.kind)).toContain("charge");
  });
});

describe("Create in the bottom bar", () => {
  it("is not there while the short_menu switch is off", () => {
    render(<BottomNav orgType="fraternity" onMore={() => {}} />);
    expect(screen.queryByRole("button", { name: /create/i })).toBeNull();
    expect(screen.getAllByRole("link")).toHaveLength(5);
  });

  it("shows nothing without the access lookup around it", () => {
    render(<CreateButton variant="bar" />);
    expect(screen.queryByRole("button", { name: /create/i })).toBeNull();
  });

  it("sits in the middle of the bar when the switch is on", () => {
    bar();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(Array.from(nav.children).map((el) => el.textContent).slice(0, 3)).toEqual(["Home", "Events", "Create"]);
  });

  it("waits for permissions before it opens, so officers never see a short list", () => {
    access.loading = true;
    granted.add("manage_events");
    bar();
    const button = screen.getByRole("button", { name: /create/i });
    expect(button).toHaveProperty("disabled", true);
    expect(button.getAttribute("aria-busy")).toBe("true");
  });

  it("shows a plain member only message, task and reimbursement", async () => {
    bar();
    await openSheet();
    expect(choices().map((b) => b.querySelector("span")?.textContent)).toEqual(["Message", "Task", "Reimbursement"]);
  });

  it("opens the fast New event page for an officer who picks Event", async () => {
    granted.add("manage_events");
    bar();
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: /^Event/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/events/new"));
  });

  it("goes to the charge form address for a treasurer who picks Charge", async () => {
    granted.add("manage_payments");
    bar();
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: /^Charge/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/payments?new=1"));
  });

  it("offers each choice as a real button, so Tab and Enter reach it", async () => {
    bar();
    await openSheet();
    const message = choices()[0];
    message.focus();
    expect(document.activeElement).toBe(message);
    expect(choices().every((b) => b.tagName === "BUTTON" && b.getAttribute("type") === "button")).toBe(true);
    // Enter on a focused button fires its click.
    fireEvent.click(message);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/chats?new=1"));
  });
});
