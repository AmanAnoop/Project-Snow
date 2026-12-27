// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.fn();
const granted = new Set<string>();
const access = { loading: false };
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/dashboard" }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: (p: string) => granted.has(p), loading: access.loading }) }));
vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgId: "o1", userId: "u1", orgTimeZone: "America/Chicago" }) }));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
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
    expect(createOptionsFor("fraternity", can).map((o) => o.kind)).toEqual(["event", "charge", "message", "task", "poll", "reimbursement"]);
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

describe("a task and a poll, made right where you are", () => {
  let sent: Array<{ url: string; body: Record<string, unknown> }>;
  let refuse: number;
  beforeEach(() => {
    sent = [];
    refuse = 0;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        sent.push({ url, body: JSON.parse(String(init.body)) });
        return refuse-- > 0 ? Response.json({ error: "The server is busy." }, { status: 503 }) : Response.json({ id: "x" }, { status: 201 });
      }
      if (url.startsWith("/api/members")) return Response.json([{ id: "m1", user_id: "u1", full_name: "Ana Reyes" }, { id: "m2", user_id: "u2", full_name: "Ben Cole" }]);
      const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
      return Response.json([{ id: "old", title: "Last month", starts_at: at(-30) }, { id: "e1", title: "Formal", starts_at: at(3) }, { id: "off", title: "Called off", starts_at: at(4), status: "cancelled" }]);
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  // The sheet ignores a second tap within 300 ms, so each step waits it out.
  const tap = async (name: string | RegExp) => { await new Promise((r) => setTimeout(r, 310)); fireEvent.click(await screen.findByRole("button", { name })); };

  it("adds a task from one answer, and leaves the page only then", async () => {
    bar();
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: /^Task/ }));
    fireEvent.change(await screen.findByLabelText("Task"), { target: { value: "Book the DJ" } });
    await tap("Next");
    await screen.findByText("Who's doing it?", { selector: "h3" });
    await tap("Next");
    await tap(/^No date/);
    expect(push).not.toHaveBeenCalled();
    refuse = 1;
    await tap("Add task");
    expect((await screen.findByRole("alert")).textContent).toBe("The server is busy.");
    await tap("Add task");
    await waitFor(() => expect(push).toHaveBeenCalledWith("/tasks"));
    expect(sent.map((s) => s.url)).toEqual(["/api/tasks", "/api/tasks"]);
    expect(sent[1].body).toEqual({ orgId: "o1", clientKey: sent[0].body.clientKey, title: "Book the DJ", assigneeMemberIds: [], dueDate: null });
  });

  it("starts a poll for an upcoming event, for people who manage events", async () => {
    granted.add("manage_events");
    bar();
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: /^Poll/ }));
    fireEvent.change(await screen.findByLabelText("Question"), { target: { value: "Which theme?" } });
    await tap("Next");
    fireEvent.change(await screen.findByLabelText("Choice 1"), { target: { value: "Neon" } });
    await tap("Next");
    expect((await screen.findByRole("alert")).textContent).toBe("Give people at least two choices.");
    fireEvent.change(screen.getByLabelText("Choice 2"), { target: { value: "Neon " } });
    await tap("Next");
    expect((await screen.findByRole("alert")).textContent).toBe("Two choices are the same.");
    fireEvent.change(screen.getByLabelText("Choice 2"), { target: { value: "Beach" } });
    await tap("Next");
    await screen.findByRole("button", { name: /^Formal/ });
    expect(screen.queryByRole("button", { name: /Last month|Called off/ })).toBeNull();
    await tap(/^Formal/);
    await tap("Start the poll");
    await waitFor(() => expect(push).toHaveBeenCalledWith("/events/e1"));
    expect(sent[0]).toEqual({ url: "/api/events/polls", body: { orgId: "o1", clientKey: expect.any(String), eventId: "e1", question: "Which theme?", options: ["Neon", "Beach"] } });
  });

  it("after a lost answer and a change, shows what was saved instead of a success", async () => {
    let first = true;
    const before = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method !== "POST") return before(url, init);
      sent.push({ url, body: JSON.parse(String(init.body)) });
      if (first) { first = false; throw new TypeError("Failed to fetch"); }
      return Response.json({ error: "This task was already added, with other details.", already: true, saved: { id: "t9", title: "Book the DJ", dueDate: null, who: ["Ana Reyes"] } }, { status: 409 });
    });
    bar();
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: /^Task/ }));
    fireEvent.change(await screen.findByLabelText("Task"), { target: { value: "Book the DJ" } });
    await tap("Next");
    await tap("Next");
    await tap("Add task");
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't reach the server");
    await tap(/^Tomorrow/);
    await tap("Add task");
    expect(await screen.findByText("Your first try was saved")).toBeTruthy();
    expect(screen.getByText("For Ana Reyes")).toBeTruthy();
    expect(screen.getByText("No date")).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open the task" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/tasks?task=t9"));
    expect(sent[1].body.clientKey).toBe(sent[0].body.clientKey);
  });
});
