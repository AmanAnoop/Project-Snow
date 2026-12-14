import { describe, expect, it } from "vitest";
import {
  daysOverdue, isOverdue, planTaskNudges, shouldEscalate, shouldNudgeAssignee, type NudgeTask,
} from "@/lib/task-escalation";
import {
  isCurrentHolder, isRolePositionKey, positionKeyFromTitle, positionTitleForKey, uniquePositionKey,
} from "@/lib/positions";

const CHI = "America/Chicago";
// Dec 10, 2026, 1am UTC = Dec 9, 7pm in Chicago.
const now = new Date("2026-12-10T01:00:00Z");

function task(partial: Partial<NudgeTask>): NudgeTask {
  return {
    id: "t1", org_id: "o1", title: "Book the venue", status: "todo",
    due_date: "2026-12-08", assigned_to: "u-assignee", ...partial,
  };
}

const org = { timeZone: CHI, presidentIds: ["u-pres"], ownerIds: ["u-owner"] };

describe("overdue decisions", () => {
  it("uses the chapter's calendar day, not UTC", () => {
    // In UTC it is already Dec 10, but in Chicago it is still Dec 9: a task due Dec 9 is not overdue yet.
    expect(planTaskNudges([task({ due_date: "2026-12-09" })], org, now)).toEqual([]);
    const nudges = planTaskNudges([task({ due_date: "2026-12-08" })], org, now);
    expect(nudges).toHaveLength(1);
    expect(nudges[0]).toMatchObject({ userId: "u-assignee", kind: "overdue", daysOverdue: 1 });
  });

  it("counts calendar days on date-only due dates", () => {
    expect(daysOverdue("2026-12-08", "2026-12-09")).toBe(1);
    expect(daysOverdue("2026-12-09", "2026-12-09")).toBe(0);
    expect(daysOverdue(null, "2026-12-09")).toBe(0);
    expect(isOverdue({ status: "todo", due_date: "2026-12-01" }, "2026-12-09")).toBe(true);
    expect(isOverdue({ status: "done", due_date: "2026-12-01" }, "2026-12-09")).toBe(false);
    expect(isOverdue({ status: "cancelled", due_date: "2026-12-01" }, "2026-12-09")).toBe(false);
  });

  it("nudges on a cadence instead of every day", () => {
    expect([1, 2, 3, 4, 7, 8, 14, 21].map(shouldNudgeAssignee)).toEqual([true, false, true, false, true, false, true, true]);
    expect([0, -1, 2].map(shouldNudgeAssignee)).toEqual([false, false, false]);
    expect([2, 3, 4, 10, 17, 11].map(shouldEscalate)).toEqual([false, true, false, true, true, false]);
  });

  it("tells the president after 3 days overdue", () => {
    const nudges = planTaskNudges([task({ due_date: "2026-12-06" })], org, now); // 3 days
    expect(nudges.map((n) => [n.userId, n.kind])).toEqual([
      ["u-assignee", "overdue"],
      ["u-pres", "escalation"],
    ]);
  });

  it("falls back to the owner when there is no president", () => {
    const nudges = planTaskNudges([task({ due_date: "2026-12-06" })], { ...org, presidentIds: [] }, now);
    expect(nudges.find((n) => n.kind === "escalation")?.userId).toBe("u-owner");
  });

  it("does not escalate to the president about their own task, and covers extra assignees once", () => {
    const nudges = planTaskNudges(
      [task({ due_date: "2026-12-06", assigned_to: "u-pres", assignee_user_ids: ["u-pres", "u-2"] })],
      org,
      now,
    );
    expect(nudges.map((n) => [n.userId, n.kind])).toEqual([
      ["u-pres", "overdue"],
      ["u-2", "overdue"],
    ]);
  });

  it("escalates unassigned overdue tasks to the president", () => {
    const nudges = planTaskNudges([task({ due_date: "2026-12-06", assigned_to: null })], org, now);
    expect(nudges).toHaveLength(1);
    expect(nudges[0]).toMatchObject({ userId: "u-pres", kind: "escalation", body: "Nobody is assigned to it." });
  });

  it("skips tasks without a due date or already finished", () => {
    expect(planTaskNudges([task({ due_date: null }), task({ id: "t2", status: "done" })], org, now)).toEqual([]);
  });
});

describe("positions", () => {
  it("makes keys that fit the database check", () => {
    expect(positionKeyFromTitle("House Manager")).toBe("house_manager");
    expect(positionKeyFromTitle("  Café / Kitchen Chair! ")).toBe("cafe_kitchen_chair");
    expect(positionKeyFromTitle("!!!")).toBe("position");
    expect(positionKeyFromTitle("x".repeat(80))).toHaveLength(40);
  });

  it("never reuses a taken key or a role key", () => {
    expect(uniquePositionKey("House Manager", ["house_manager"])).toBe("house_manager_2");
    expect(uniquePositionKey("Treasurer", [])).toBe("treasurer_2");
    expect(isRolePositionKey("risk_manager")).toBe(true);
    expect(isRolePositionKey("general_member")).toBe(false);
    expect(isRolePositionKey("house_manager")).toBe(false);
  });

  it("titles keys from loaded rows, then role labels", () => {
    expect(positionTitleForKey("risk_manager", { risk_manager: "Risk Chair" })).toBe("Risk Chair");
    expect(positionTitleForKey("risk_manager")).toBe("Risk Manager");
    expect(positionTitleForKey("house_manager")).toBe("House Manager");
  });

  it("treats ends_on as the first day the seat is no longer held", () => {
    expect(isCurrentHolder({ user_id: "u", starts_on: "2026-12-01", ends_on: null }, "2026-12-09")).toBe(true);
    expect(isCurrentHolder({ user_id: "u", starts_on: "2026-12-01", ends_on: "2026-12-09" }, "2026-12-09")).toBe(false);
    expect(isCurrentHolder({ user_id: "u", starts_on: "2026-12-10", ends_on: null }, "2026-12-09")).toBe(false);
  });
});
