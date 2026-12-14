import { describe, expect, it } from "vitest";
import { buildMemberTodos } from "@/lib/todos";

const now = new Date("2026-03-10T18:00:00Z"); // Mar 10, 1pm in Chicago
const opts = { timeZone: "America/Chicago", now };

describe("buildMemberTodos", () => {
  it("draws from every module and puts overdue first", () => {
    const todos = buildMemberTodos(
      {
        dues: { outstanding: 300, overdueAmount: 100, nextDueDate: "2026-03-01" },
        tasks: [
          { id: "t1", title: "Book DJ", due_date: "2026-03-20" },
          { id: "t2", title: "Order shirts", due_date: "2026-03-11" },
          { id: "t3", title: "Done already", due_date: "2026-03-01", status: "done" },
        ],
        formsLeft: 2,
        rsvps: [{ id: "e1", title: "Mixer", starts_at: "2026-03-12T01:00:00Z" }],
        nme: { done: 4, total: 6 },
        studyHours: { logged: 2.5, goal: 4, periodLabel: "hours this week" },
      },
      opts,
    );
    expect(todos.map((t) => t.kind)).toEqual(["dues", "task", "rsvp", "task", "form", "nme", "study_hours"]);
    expect(todos[0]).toMatchObject({ title: "Pay $100.00 overdue dues", urgency: "overdue", detail: "$300.00 owed in total" });
    expect(todos.find((t) => t.id === "task:t2")?.urgency).toBe("soon");
    expect(todos.find((t) => t.id === "task:t3")).toBeUndefined();
    expect(todos.find((t) => t.kind === "form")?.title).toBe("Sign 2 required forms");
    expect(todos.find((t) => t.kind === "nme")?.title).toBe("Finish 2 required NME modules");
    expect(todos.find((t) => t.kind === "study_hours")?.title).toBe("Log 1.5 more study hours");
  });

  it("returns nothing when the member is all caught up", () => {
    expect(
      buildMemberTodos(
        { dues: { outstanding: 0, overdueAmount: 0, nextDueDate: null }, tasks: [], formsLeft: 0, nme: { done: 6, total: 6 } },
        opts,
      ),
    ).toEqual([]);
  });

  it("asks members going to an event to sign its forms the day before", () => {
    const [t] = buildMemberTodos(
      { eventForms: [{ id: "f1", title: "Event waiver — Mixer", eventStartsAt: "2026-03-14T02:00:00Z" }] },
      opts,
    );
    // Event is Mar 13 at 9pm Chicago → due Mar 12, which is within 3 days.
    expect(t).toMatchObject({ kind: "form", title: "Sign: Event waiver — Mixer", due: "2026-03-12", urgency: "soon", href: "/forms/f1/fill" });
  });

  it("lists open standards obligations with their due date", () => {
    const [t] = buildMemberTodos({ obligations: [{ id: "o1", description: "Alcohol education course", due_date: "2026-03-05" }] }, opts);
    expect(t).toMatchObject({ kind: "obligation", href: "/standards/mine", urgency: "overdue" });
  });

  it("uses the chapter's calendar day for due dates", () => {
    // Due Mar 10 is today in Chicago, so it is due soon, not overdue.
    const [t] = buildMemberTodos({ tasks: [{ id: "a", title: "x", due_date: "2026-03-10" }] }, opts);
    expect(t.urgency).toBe("soon");
  });

  it("adds officer approvals, needs-info requests and open maintenance", () => {
    const todos = buildMemberTodos(
      {
        reimbursementApprovals: [
          { id: "r1", amount: 40, submittedAt: "2026-03-02T15:00:00Z" },
          { id: "r2", amount: 310.5, submittedAt: "2026-03-09T15:00:00Z" },
        ],
        reimbursementsNeedingInfo: 1,
        maintenance: { open: 3, urgent: 1 },
      },
      opts,
    );
    const approval = todos.find((t) => t.id === "reimbursement_approvals");
    expect(approval).toMatchObject({
      kind: "approval",
      title: "Approve 2 reimbursements",
      detail: "$350.50 in total · oldest waiting 8 days",
      urgency: "overdue",
      href: "/reimbursements",
    });
    expect(todos.find((t) => t.id === "reimbursement_needs_info")?.title).toBe("Add info to your reimbursement request");
    expect(todos.find((t) => t.kind === "maintenance")).toMatchObject({
      title: "3 open maintenance requests",
      detail: "1 urgent",
      urgency: "soon",
    });
    expect(todos[0].id).toBe("reimbursement_approvals");
  });

  it("skips approvals and maintenance when there are none", () => {
    expect(buildMemberTodos({ reimbursementApprovals: [], reimbursementsNeedingInfo: 0, maintenance: { open: 0, urgent: 0 } }, opts)).toEqual([]);
  });
});
