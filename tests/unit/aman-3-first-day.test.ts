// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { FirstDay } from "@/components/dashboard/first-day";
import { firstSteps, newSeat, type FirstDayFacts } from "@/lib/dashboard-first-day";

const now = new Date("2026-12-26T18:00:00Z");
const tz = "America/Chicago";
const facts = (over: Partial<FirstDayFacts> = {}): FirstDayFacts => ({
  owers: 6, outstanding: 1240, pendingReimbursements: 2, budgetTotal: 0,
  upcomingEvents: 3, draftEvents: 1, heldForRisk: 1, seatTasks: 0, activeRecruits: 9, ...over,
});
const can = (...perms: string[]) => (p: string) => perms.includes(p);
const treasurer = { key: "treasurer", title: "Treasurer", since: "2026-12-20" };

describe("first day in a seat", () => {
  it("gives a new treasurer three real tasks from the chapter's data", () => {
    const steps = firstSteps(treasurer, facts(), can("manage_payments", "manage_budget"));
    expect(steps.map((s) => s.text)).toEqual(["Collect $1,240 from 6 members", "Review 2 reimbursement requests", "Set this term's budget"]);
    expect(steps.map((s) => s.href)).toEqual(["/payments", "/reimbursements", "/finance"]);
  });

  it("puts work left for the seat first", () => {
    const steps = firstSteps(treasurer, facts({ seatTasks: 2 }), can("manage_payments"));
    expect(steps[0].text).toBe("Pick up 2 tasks left for the Treasurer");
  });

  it("leaves a step out when the data gives no reason for it", () => {
    const steps = firstSteps(treasurer, facts({ owers: 0, pendingReimbursements: 0, budgetTotal: 5000 }), can("manage_payments", "manage_budget"));
    expect(steps).toEqual([]);
  });

  it("gives other seats their own steps", () => {
    const social = firstSteps({ key: "social", title: "Social Chair", since: "2026-12-20" }, facts(), can("manage_events"));
    expect(social.map((s) => s.id)).toEqual(["drafts"]);
    const risk = firstSteps({ key: "risk", title: "Risk Manager", since: "2026-12-20" }, facts(), can("manage_incidents"));
    expect(risk.map((s) => s.id)).toEqual(["risk"]);
    const planner = firstSteps({ key: "social", title: "Social Chair", since: "2026-12-20" }, facts({ draftEvents: 0, upcomingEvents: 0 }), can("manage_events"));
    expect(planner.map((s) => s.href)).toEqual(["/events/new"]);
  });

  it("counts someone as new for 30 days in the chapter's zone", () => {
    expect(newSeat([treasurer], tz, now)?.key).toBe("treasurer");
    expect(newSeat([{ ...treasurer, since: "2026-11-26" }], tz, now)?.key).toBe("treasurer");
    expect(newSeat([{ ...treasurer, since: "2026-11-25" }], tz, now)).toBeNull();
    expect(newSeat([], tz, now)).toBeNull();
  });

  it("picks the newest seat when someone holds two", () => {
    const seat = newSeat([{ ...treasurer, since: "2026-12-01" }, { key: "social", title: "Social Chair", since: "2026-12-18T10:00:00Z" }], tz, now);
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
