// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, expect, describe, it, vi } from "vitest";
import { ChargeSheet } from "@/components/payments/charge-sheet";
import { RemindSheet } from "@/components/payments/remind-sheet";

let now = 0;
let posts: Array<Record<string, unknown>>;
let reply: (body: Record<string, unknown>) => Response | Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  now = new Date("2026-08-20T12:00:00Z").getTime();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  posts = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    posts.push(body);
    return reply(body);
  }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const tap = (name: string) => { fireEvent.click(screen.getByRole("button", { name })); now += 1000; };
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sent = () => posts.filter((p) => !p.preview);

describe("charge dues in three answers", () => {
  const show = () => {
    const on = { onClose: vi.fn(), onCharged: vi.fn(), onMore: vi.fn() };
    render(<ChargeSheet open orgId="o1" timeZone="America/New_York" {...on} />);
    return on;
  };
  const answer = async () => {
    tap("Next");
    type("Amount for each member", "300.50"); tap("Next");
    type("Due date", "2099-09-15"); tap("Next");
    await screen.findByText("Charge 148 members?");
  };
  beforeEach(() => { reply = (b) => (b.preview ? json({ members: 148 }) : json({ membersCharged: 148 }, 201)); });

  it("shows who, how much and when before it charges anyone, then charges that many", async () => {
    const on = show();
    await answer();
    for (const text of ["Semester dues", "$300.50", "Sep 15, 2099", "$44,474.00"]) expect(screen.getByText(text)).toBeTruthy();
    expect(sent()).toHaveLength(0);
    tap("Charge 148 members");
    await waitFor(() => expect(on.onCharged).toHaveBeenCalledWith("Charged 148 members $300.50 each."));
    expect(sent()).toEqual([{ orgId: "o1", title: "Semester dues", amount: 300.5, dueDate: "2099-09-15", expectedCount: 148, requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
    expect(on.onClose).toHaveBeenCalled();
  });

  it("asks again for an amount or a day that can't be right", () => {
    show();
    tap("Next");
    for (const bad of ["", "0", "12,50", "abc", "200000"]) { type("Amount for each member", bad); tap("Next"); expect(screen.getByRole("alert")).toBeTruthy(); }
    type("Amount for each member", "50"); tap("Next");
    tap("Next");
    expect(screen.getByRole("alert").textContent).toMatch(/Pick a day/);
    type("Due date", "2020-01-01"); tap("Next");
    expect(screen.getByRole("alert").textContent).toMatch(/has passed/);
  });

  it("a second try after a lost answer uses the same key, and the full form is no longer offered", async () => {
    const on = show();
    await answer();
    const good = reply;
    reply = () => { throw new TypeError("offline"); };
    tap("Charge 148 members");
    expect((await screen.findByRole("alert")).textContent).toMatch(/nobody is charged twice/);
    expect(screen.queryByRole("button", { name: "Add a late fee or repeat it" })).toBeNull();
    reply = good;
    tap("Charge 148 members");
    await waitFor(() => expect(on.onCharged).toHaveBeenCalled());
    expect(new Set(sent().map((p) => p.requestKey)).size).toBe(1);
  });

  it("shows the new number and charges nobody when the chapter changed", async () => {
    show();
    await answer();
    reply = () => json({ error: "This now charges 149 members. Check and try again.", members: 149 }, 409);
    tap("Charge 148 members");
    expect(await screen.findByRole("button", { name: "Charge 149 members" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/149/);
  });

  it("can't charge before it knows how many, and counts again when asked", async () => {
    reply = () => json({ error: "Couldn't reach the database." }, 500);
    show();
    tap("Next"); type("Amount for each member", "50"); tap("Next"); tap("No due date");
    await screen.findByText("Couldn't count your members");
    reply = (b) => (b.preview ? json({ members: 2 }) : json({ membersCharged: 2 }));
    tap("Count again");
    expect(await screen.findByText("Charge 2 members?")).toBeTruthy();
    expect(screen.getByText("No due date")).toBeTruthy();
    expect(sent()).toHaveLength(0);
  });

  it("the full form can't be opened while the charge is on its way", async () => {
    const on = show();
    await answer();
    let finish = (_: Response) => {};
    reply = () => new Promise<Response>((done) => { finish = done; });
    const link = screen.getByRole("button", { name: "Add a late fee or repeat it" });
    fireEvent.click(screen.getByRole("button", { name: "Charge 148 members" }));
    // The very next tap, before anything is drawn again, and after.
    fireEvent.click(link);
    await waitFor(() => expect(sent()).toHaveLength(1));
    fireEvent.click(link);
    expect(screen.queryByRole("button", { name: "Add a late fee or repeat it" })).toBeNull();
    finish(json({ membersCharged: 148 }, 201));
    await waitFor(() => expect(on.onCharged).toHaveBeenCalled());
    expect(on.onMore).not.toHaveBeenCalled();
    expect(sent()).toHaveLength(1);
  });

  it("the full form stays closed when a retry is refused after a lost answer, and comes back after a plain refusal", async () => {
    show();
    await answer();
    reply = () => json({ error: "Not now." }, 400);
    tap("Charge 148 members");
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Add a late fee or repeat it" })).toBeTruthy();
    reply = () => json({}, 500);
    tap("Charge 148 members");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/nobody is charged twice/));
    reply = () => json({ error: "Not now." }, 400);
    tap("Charge 148 members");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Not now."));
    expect(screen.queryByRole("button", { name: "Add a late fee or repeat it" })).toBeNull();
  });

  it("asks before charging the same thing again", async () => {
    const on = show();
    await answer();
    reply = (b) => (b.againAfter ? json({ membersCharged: 148 }, 201) : json({ error: "Members were charged a few minutes ago.", justCharged: "c1" }, 409));
    tap("Charge 148 members");
    await screen.findByText("Charge 148 members again?");
    expect(on.onCharged).not.toHaveBeenCalled();
    tap("Charge 148 members again");
    await waitFor(() => expect(on.onCharged).toHaveBeenCalled());
    expect(sent().map((p) => p.againAfter)).toEqual([undefined, "c1"]);
  });

  it("a yes is for the charge that was shown: changing the amount takes it back", async () => {
    show();
    await answer();
    reply = () => json({ error: "Members were charged a few minutes ago.", justCharged: "c1" }, 409);
    tap("Charge 148 members");
    await screen.findByText("Charge 148 members again?");
    tap("Back"); tap("Back");
    type("Amount for each member", "40"); tap("Next"); tap("Next");
    expect(await screen.findByText("Charge 148 members?")).toBeTruthy();
    reply = () => json({ membersCharged: 148 }, 201);
    tap("Charge 148 members");
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toMatchObject({ amount: 40 });
    expect(sent()[1]).not.toHaveProperty("againAfter");
  });

  it("asks once more when another phone said again first", async () => {
    show();
    await answer();
    let latest = "c1";
    reply = () => json({ error: "Members were charged a few minutes ago.", justCharged: latest }, 409);
    tap("Charge 148 members");
    await screen.findByText("Charge 148 members again?");
    latest = "c2";
    tap("Charge 148 members again");
    await waitFor(() => expect(sent()).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Charge 148 members again" }).hasAttribute("disabled")).toBe(false));
    tap("Charge 148 members again");
    await waitFor(() => expect(sent().map((p) => p.againAfter)).toEqual([undefined, "c1", "c2"]));
  });

  it("carries the answers to the full form", async () => {
    const on = show();
    await answer();
    tap("Add a late fee or repeat it");
    expect(on.onMore).toHaveBeenCalledWith(expect.objectContaining({ title: "Semester dues", amount: "300.50", dueDate: "2099-09-15" }));
  });
});

describe("remind everyone who owes", () => {
  const show = () => {
    const on = { onClose: vi.fn(), onSent: vi.fn(), onPartlySent: vi.fn(), onUnsure: vi.fn(), onMore: vi.fn() };
    render(<RemindSheet open orgId="o1" {...on} />);
    return on;
  };
  beforeEach(() => { reply = (b) => (b.preview ? json({ people: 42, late: 12, onPlan: 3 }) : json({ reminded: b.expectedCount, notReached: 0, message: `Reminded ${b.expectedCount} people.` })); });

  it("one tap sends to the number shown, and says who is left out", async () => {
    const on = show();
    expect(await screen.findByRole("heading", { name: "Remind 42 members who owe?" })).toBeTruthy();
    expect(screen.getByText("3 members on a payment plan are left out.")).toBeTruthy();
    tap("Send to 42 members");
    await waitFor(() => expect(on.onSent).toHaveBeenCalledWith("Reminded 42 people."));
    expect(sent()).toEqual([{ orgId: "o1", sendVia: "both", includePaymentPlans: false, audience: "all_unpaid", expectedCount: 42 }]);
  });

  it("the full form can't be opened while the reminder is on its way", async () => {
    const on = show();
    await screen.findByRole("heading", { name: "Remind 42 members who owe?" });
    let finish = (_: Response) => {};
    reply = () => new Promise<Response>((done) => { finish = done; });
    const link = screen.getByRole("button", { name: "Pick people or change the message" });
    fireEvent.click(screen.getByRole("button", { name: "Send to 42 members" }));
    fireEvent.click(link);
    await waitFor(() => expect(sent()).toHaveLength(1));
    fireEvent.click(link);
    expect((link as HTMLButtonElement).disabled).toBe(true);
    finish(json({ reminded: 42, notReached: 0, message: "Reminded 42 people." }));
    await waitFor(() => expect(on.onSent).toHaveBeenCalled());
    expect(on.onMore).not.toHaveBeenCalled();
    expect(sent()).toHaveLength(1);
  });

  it("can go only to people who are late", async () => {
    show();
    await screen.findByRole("heading", { name: "Remind 42 members who owe?" });
    fireEvent.click(screen.getByText("Only people who are late"));
    tap("Send to 12 members");
    await waitFor(() => expect(sent()[0]).toMatchObject({ audience: "overdue_only", expectedCount: 12 }));
  });

  it("sends nothing when everyone who owes is on a plan", async () => {
    reply = () => json({ people: 0, late: 0, onPlan: 3 });
    show();
    await screen.findByRole("heading", { name: "Nobody to remind" });
    expect(screen.getByText("Everyone who owes is on a payment plan.")).toBeTruthy();
    tap("Check again");
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(sent()).toHaveLength(0);
  });

  it("doesn't offer the same send again when it can't tell whether it went out", async () => {
    const on = show();
    await screen.findByRole("heading", { name: "Remind 42 members who owe?" });
    reply = () => json({ error: "x" }, 500);
    tap("Send to 42 members");
    await waitFor(() => expect(on.onUnsure).toHaveBeenCalled());
    expect(on.onClose).toHaveBeenCalled();
  });
});

it("both sheets are readable with a screen reader", async () => {
  reply = () => json({ members: 2, people: 5, late: 2, onPlan: 1 });
  for (const sheet of [<ChargeSheet key="c" open orgId="o1" timeZone="UTC" onClose={() => {}} onCharged={() => {}} onMore={() => {}} />, <RemindSheet key="r" open orgId="o1" onClose={() => {}} onSent={() => {}} onPartlySent={() => {}} onUnsure={() => {}} />]) {
    render(sheet);
    await waitFor(() => expect(posts.length).toBeGreaterThan(0));
    const { violations } = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(violations.map((v) => v.id)).toEqual([]);
    cleanup();
  }
});
