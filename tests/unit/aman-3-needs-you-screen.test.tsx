// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

import { NeedsYou } from "@/components/dashboard/needs-you";
import type { NeedsYouCard } from "@/lib/dashboard-needs-you";

const approve: NeedsYouCard = { kind: "approve_reimbursement", id: "a", reimbursementId: "r1", step: "treasurer", who: "Sam Lee", amount: 42, what: "Pizza for rush", waitingDays: 3 };
const remind: NeedsYouCard = { kind: "remind_overdue", id: "b", people: 4, amount: 600 };
const assign: NeedsYouCard = { kind: "assign_task", id: "c", taskId: "t1", title: "Book the venue", dueDate: "2026-12-25", overdue: true };
const people = [{ id: "m1", name: "Jo Park" }, { id: "m2", name: "Ana Ruiz" }];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function show(cards: NeedsYouCard[]) {
  return render(<NeedsYou orgId="o1" cards={cards} people={people} nextEvent={{ id: "e9", title: "Chapter meeting", startsAt: "2026-12-28T01:00:00Z" }} timeZone="America/Chicago" />);
}

beforeEach(() => refresh.mockReset());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Needs you on Home", () => {
  it("says what needs you, then the next event", () => {
    show([approve, remind]);
    expect(screen.getByRole("heading", { name: "2 things need you" })).toBeTruthy();
    expect(screen.getByText("Sam Lee asked to be paid back $42")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Chapter meeting" }).getAttribute("href")).toBe("/events/e9");
  });

  it("says so when nothing needs you", () => {
    show([]);
    expect(screen.getByRole("heading", { name: "Nothing needs you right now" })).toBeTruthy();
  });

  it("approves after a review, and only then takes the card away", async () => {
    const fetch = vi.fn(async () => json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    show([approve]);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect((await screen.findAllByText("Approve $42 for Sam Lee?")).length).toBeGreaterThan(0);
    expect(screen.getByText(/doesn't send any money/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Approve $42" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/reimbursements");
    expect(JSON.parse(String(init.body))).toEqual({ id: "r1", action: "approve", step: "treasurer" });
    await waitFor(() => expect(screen.queryByText("Sam Lee asked to be paid back $42")).toBeNull());
    expect(refresh).toHaveBeenCalled();
  });

  it("keeps the card and says why when the approval fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "Add a receipt before approving." }, 400)));
    show([approve]);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve $42" }));
    expect(await screen.findByText("Add a receipt before approving.")).toBeTruthy();
    expect(screen.getByText("Sam Lee asked to be paid back $42")).toBeTruthy();
  });

  it("checks how many people a reminder reaches, and sends only that number", async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      return body.preview ? json({ people: 3, late: 3, onPlan: 0 }) : json({ reminded: 3, notReached: 0, message: "Reminded 3 people." });
    });
    vi.stubGlobal("fetch", fetch);
    show([remind]);
    fireEvent.click(screen.getByRole("button", { name: "Remind" }));
    expect((await screen.findAllByText("Remind 3 members who owe?")).length).toBeGreaterThan(0);
    expect(screen.getByText(/No texts/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send to 3 members" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const sent = JSON.parse(String((fetch.mock.calls[1] as unknown as [string, RequestInit])[1].body));
    expect(sent).toEqual({ orgId: "o1", audience: "all_unpaid", sendVia: "both", includePaymentPlans: false, expectedCount: 3 });
    await waitFor(() => expect(screen.queryByText("4 members are late on dues")).toBeNull());
    expect(screen.getByRole("status").textContent).toBe("Reminded 3 people.");
  });

  /** Taps Remind, then Send, with this answer from the server. */
  async function send(answer: unknown) {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) =>
      (JSON.parse(String(init?.body)).preview ? json({ people: 3 }) : json(answer)));
    vi.stubGlobal("fetch", fetch);
    show([remind]);
    fireEvent.click(screen.getByRole("button", { name: "Remind" }));
    fireEvent.click(await screen.findByRole("button", { name: "Send to 3 members" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  }

  it("keeps the card when only some people were reached, says so, and doesn't offer the same send again", async () => {
    await send({ reminded: 2, notReached: 1, message: "Reminded 2 of 3 people. 1 could not be reached." });
    expect((await screen.findByRole("status")).textContent).toBe("Reminded 2 of 3 people. 1 could not be reached.");
    expect(screen.getByText("4 members are late on dues")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remind" })).toBeNull();
    expect(screen.getByRole("link", { name: "Open Dues" }).getAttribute("href")).toBe("/payments");
  });

  it("stays open and says so when nobody was reached", async () => {
    await send({ reminded: 0, notReached: 3, message: "Reminded 0 of 3 people. 3 could not be reached." });
    expect(await screen.findByText("Reminded 0 of 3 people. 3 could not be reached.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send to 3 members" })).toBeTruthy();
    expect(screen.getByText("4 members are late on dues")).toBeTruthy();
  });

  it("doesn't call it sent when the answer doesn't say who was reached", async () => {
    await send({ ok: true });
    expect(await screen.findByText(/couldn't confirm the reminder went out/)).toBeTruthy();
  });

  it("shows the new number when it changed before sending", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      return body.preview ? json({ people: 3 }) : json({ error: "This now goes to 2 people. Check and send again.", people: 2 }, 409);
    }));
    show([remind]);
    fireEvent.click(screen.getByRole("button", { name: "Remind" }));
    fireEvent.click(await screen.findByRole("button", { name: "Send to 3 members" }));
    expect(await screen.findByText("This now goes to 2 people. Check and send again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send to 2 members" })).toBeTruthy();
  });

  it("assigns a task after picking a person and reviewing", async () => {
    const fetch = vi.fn(async () => json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    show([assign]);
    fireEvent.click(screen.getByRole("button", { name: "Assign" }));
    await screen.findByText("Who should do this?", { selector: "h3" });
    fireEvent.click(screen.getByRole("button", { name: /Jo Park/ }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText(/Jo Park will see/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
    // A tap this soon after Next is the rest of the same tap, so wait as a person would.
    await new Promise((r) => setTimeout(r, 350));
    // The sheet's own button, not the card's.
    fireEvent.click(screen.getByRole("dialog").querySelector<HTMLButtonElement>('button[type="submit"]')!);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/tasks");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ id: "t1", assigneeMemberIds: ["m1"], assignedPosition: null });
  });

  it("shows a task's due date as a day, with no made-up time", () => {
    show([assign]);
    const line = screen.getByText(/^Due/);
    expect(line.textContent).toMatch(/25/);
    expect(line.textContent).not.toMatch(/\d:\d\d/);
  });

  it("checks again from the same button when the first check failed", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => (++calls === 1 ? json({ error: "timeout" }, 500) : json({ people: 2 }))));
    show([remind]);
    fireEvent.click(screen.getByRole("button", { name: "Remind" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check again" }));
    expect(await screen.findByRole("button", { name: "Send to 2 members" })).toBeTruthy();
  });

  it("doesn't offer the same reminder again when it can't tell whether it went out", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (body.preview) return json({ people: 3 });
      throw new TypeError("network down");
    }));
    show([remind]);
    fireEvent.click(screen.getByRole("button", { name: "Remind" }));
    fireEvent.click(await screen.findByRole("button", { name: "Send to 3 members" }));
    expect(await screen.findByText(/couldn't confirm the reminder went out/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remind" })).toBeNull();
  });

  it("gives only the most urgent card the main button, and ties each button to its sentence", () => {
    show([approve, remind]);
    const approveButton = screen.getByRole("button", { name: "Approve" });
    const remindButton = screen.getByRole("button", { name: "Remind" });
    expect(approveButton.className).toContain("bg-primary");
    expect(remindButton.className).not.toContain("bg-primary");
    expect(document.getElementById(String(approveButton.getAttribute("aria-describedby")))?.textContent).toBe("Sam Lee asked to be paid back $42");
  });

  it("says a risk hold is waiting, without claiming this officer signs it", () => {
    show([{ kind: "risk_hold", id: "r", eventId: "e1", title: "Formal", startsAt: "2027-01-05T02:00:00Z" }]);
    expect(screen.getByText("Formal is held until risk approval")).toBeTruthy();
  });
});
