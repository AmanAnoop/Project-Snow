// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { FirstDay } from "@/components/dashboard/first-day";
import { firstSteps, loadFirstDay, newSeat, type FirstDayDb, type FirstDayFacts } from "@/lib/dashboard-first-day";

const now = new Date("2026-12-26T18:00:00Z");
const tz = "America/Chicago";
const facts = (over: Partial<FirstDayFacts> = {}): FirstDayFacts => ({
  owers: 6, outstanding: 1240, reimbursementsToApprove: 2, hasBudget: false,
  upcomingEvents: 3, draftEvents: 1, heldForRisk: 1, seatTasks: 0, activeRecruits: 9, ...over,
});
const can = (...perms: string[]) => (p: string) => perms.includes(p);
const treasurer = { key: "treasurer", title: "Treasurer", since: "2026-12-20" };

describe("first day in a seat", () => {
  it("gives a new treasurer three real tasks from the chapter's data", () => {
    const steps = firstSteps(treasurer, facts(), can("manage_payments", "manage_budget"));
    expect(steps.map((s) => s.text)).toEqual(["Collect $1,240 from 6 members", "Approve 2 reimbursement requests", "Set up the chapter budget"]);
    expect(steps.map((s) => s.href)).toEqual(["/payments", "/reimbursements", "/finance?tab=budget"]);
  });

  it("puts work left for the seat first", () => {
    expect(firstSteps(treasurer, facts({ seatTasks: 2 }), can("manage_payments"))[0].text).toBe("Pick up 2 tasks left for the Treasurer");
  });

  it("leaves a step out when the data gives no reason for it", () => {
    const steps = firstSteps(treasurer, facts({ owers: 0, reimbursementsToApprove: 0, hasBudget: true }), can("manage_payments", "manage_budget"));
    expect(steps).toEqual([]);
  });

  it("says nothing about a budget or the calendar when those reads failed", () => {
    const steps = firstSteps({ key: "x", title: "Officer", since: "2026-12-20" }, facts({ owers: 0, reimbursementsToApprove: 0, hasBudget: null, draftEvents: 0, upcomingEvents: null, heldForRisk: 0, activeRecruits: 0 }), () => true);
    expect(steps).toEqual([]);
  });

  it("lets the seat decide what comes first, with the same permissions", () => {
    const officer = can("manage_payments", "manage_budget", "manage_events", "manage_incidents", "manage_recruitment");
    const social = firstSteps({ key: "social_chair", title: "Social Chair", since: "2026-12-20" }, facts(), officer);
    const risk = firstSteps({ key: "risk_manager", title: "Risk Manager", since: "2026-12-20" }, facts(), officer);
    const money = firstSteps(treasurer, facts(), officer);
    expect(social[0].id).toBe("drafts");
    expect(risk[0].id).toBe("risk");
    expect(money[0].id).toBe("collect");
  });

  it("never offers a step the person's permissions don't allow", () => {
    expect(firstSteps({ key: "social_chair", title: "Social Chair", since: "2026-12-20" }, facts(), can("manage_events")).map((s) => s.id)).toEqual(["drafts"]);
    expect(firstSteps({ key: "social_chair", title: "Social Chair", since: "2026-12-20" }, facts({ draftEvents: 0, upcomingEvents: 0 }), can("manage_events")).map((s) => s.href)).toEqual(["/events/new"]);
  });

  it("counts the first 30 days, including the first, in the chapter's zone", () => {
    expect(newSeat([treasurer], tz, now)?.key).toBe("treasurer");
    expect(newSeat([{ ...treasurer, since: "2026-11-27" }], tz, now)?.key).toBe("treasurer");
    expect(newSeat([{ ...treasurer, since: "2026-11-26" }], tz, now)).toBeNull();
    expect(newSeat([], tz, now)).toBeNull();
  });

  it("picks the newest seat when someone holds two", () => {
    const seat = newSeat([{ ...treasurer, since: "2026-12-01" }, { key: "social_chair", title: "Social Chair", since: "2026-12-18" }], tz, now);
    expect(seat?.title).toBe("Social Chair");
  });

  it("shows each step as a link to the real page, and nothing with no steps", () => {
    const { container, rerender } = render(createElement(FirstDay, { seatTitle: "Treasurer", steps: firstSteps(treasurer, facts(), can("manage_payments")) }));
    expect(screen.getByRole("heading", { name: "New as Treasurer? Start here" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Collect \$1,240/ }).getAttribute("href")).toBe("/payments");
    rerender(createElement(FirstDay, { seatTitle: "Treasurer", steps: [] }));
    expect(container.textContent).toBe("");
  });
});

describe("loading the first day", () => {
  type Answer = { data: unknown; error: { message: string } | null; count?: number | null };
  function db(answers: Record<string, Answer>): FirstDayDb {
    return {
      from: (table: string) => {
        const answer = answers[table] ?? { data: [], error: null };
        const chain: Record<string, unknown> = { then: (ok: (v: Answer) => unknown) => Promise.resolve(answer).then(ok) };
        chain.select = () => chain;
        chain.eq = () => chain;
        chain.not = () => Promise.resolve(answer);
        return chain;
      },
    };
  }
  const input = () => ({ orgId: "o1", userId: "u1", timeZone: tz, now, can: can("manage_payments", "manage_budget"), facts: facts() });
  const holder = (key: string, title: string, startsOn: string | null, endsOn: string | null = null, asArray = false) => ({
    starts_on: startsOn, ends_on: endsOn, created_at: "2026-12-01T10:00:00Z", org_positions: asArray ? [{ key, title }] : { key, title },
  });

  it("finds a new treasurer's seat whether the seat comes as an object or a list", async () => {
    for (const asArray of [false, true]) {
      const result = await loadFirstDay(db({ org_position_holders: { data: [holder("treasurer", "Treasurer", "2026-12-20", null, asArray)], error: null }, tasks: { data: null, error: null, count: 1 } }), input());
      expect(result?.seat.title).toBe("Treasurer");
      expect(result?.steps.map((s) => s.id)).toEqual(["seat-tasks", "collect", "reimburse"]);
    }
  });

  it("shows nothing when the seats read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadFirstDay(db({ org_position_holders: { data: null, error: { message: "timeout" } } }), input())).toBeNull();
  });

  it("leaves out the seat's tasks when they can't be counted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await loadFirstDay(db({ org_position_holders: { data: [holder("treasurer", "Treasurer", "2026-12-20")], error: null }, tasks: { data: null, error: { message: "timeout" } } }), input());
    expect(result?.steps.map((s) => s.id)).not.toContain("seat-tasks");
  });

  it("skips the founder's owner seat, seats that ended, and seats not started yet", async () => {
    const rows = [holder("owner", "Owner", "2026-12-20"), holder("treasurer", "Treasurer", "2026-12-01", "2026-12-20"), holder("social_chair", "Social Chair", "2027-01-05")];
    expect(await loadFirstDay(db({ org_position_holders: { data: rows, error: null } }), input())).toBeNull();
  });
});
