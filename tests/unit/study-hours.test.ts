import { describe, expect, it } from "vitest";
import {
  canVerifySession, currentWeekStart, isInWeek, normalizeGoal, summarizeWeek, toDateKey,
  weekEndKey, weekStartKey, weeklyProgress,
} from "@/lib/study-hours";

describe("weeks", () => {
  it("start on Monday", () => {
    expect(weekStartKey("2026-03-09")).toBe("2026-03-09"); // Monday
    expect(weekStartKey("2026-03-11")).toBe("2026-03-09"); // Wednesday
    expect(weekStartKey("2026-03-15")).toBe("2026-03-09"); // Sunday belongs to the week before
    expect(weekStartKey("2026-03-16")).toBe("2026-03-16");
    expect(weekEndKey("2026-03-11")).toBe("2026-03-15");
  });

  it("cross month and year boundaries", () => {
    expect(weekStartKey("2027-01-01")).toBe("2026-12-28");
    expect(weekStartKey("2026-03-01")).toBe("2026-02-23");
  });

  it("decide this week in the chapter time zone", () => {
    // Monday 03:00 UTC is still Sunday evening in Chicago.
    const now = new Date("2026-03-16T03:00:00Z");
    expect(currentWeekStart("America/Chicago", now)).toBe("2026-03-09");
    expect(currentWeekStart("UTC", now)).toBe("2026-03-16");
  });

  it("use date-only keys without shifting", () => {
    expect(toDateKey("2026-03-15")).toBe("2026-03-15");
    expect(toDateKey("2026-03-15T23:30:00Z")).toBe("2026-03-15");
    expect(toDateKey("garbage")).toBeNull();
    expect(isInWeek("2026-03-15", "2026-03-09")).toBe(true);
    expect(isInWeek("2026-03-16", "2026-03-09")).toBe(false);
    expect(isInWeek("2026-03-08", "2026-03-09")).toBe(false);
  });
});

describe("normalizeGoal", () => {
  it("accepts positive numbers and strings", () => {
    expect(normalizeGoal(10)).toBe(10);
    expect(normalizeGoal("7.5")).toBe(7.5);
    expect(normalizeGoal(0)).toBe(0);
    expect(normalizeGoal(-3)).toBe(0);
    expect(normalizeGoal("abc")).toBe(0);
    expect(normalizeGoal(null)).toBe(0);
    expect(normalizeGoal(500)).toBe(168);
  });
});

describe("weeklyProgress", () => {
  const members = [
    { id: "b", full_name: "Ben" },
    { id: "a", full_name: "Alex" },
    { id: "c", full_name: "Cam" },
  ];
  const sessions = [
    { member_id: "a", session_date: "2026-03-09", hours: 3, verified_at: "2026-03-10T00:00:00Z" },
    { member_id: "a", session_date: "2026-03-15", hours: "2.5", verified_at: null },
    { member_id: "a", session_date: "2026-03-16", hours: 4, verified_at: null }, // next week
    { member_id: "a", session_date: "2026-03-08", hours: 4, verified_at: null }, // last week
    { member_id: "b", session_date: "2026-03-12", hours: 6, verified_at: "x" },
    { member_id: "zz", session_date: "2026-03-12", hours: 6, verified_at: "x" }, // not a member
  ];

  it("totals logged, verified and unverified per member for the week", () => {
    const rows = weeklyProgress({ weekStart: "2026-03-11", members, sessions, chapterGoal: 5 });
    expect(rows.map((r) => r.name)).toEqual(["Alex", "Ben", "Cam"]);
    expect(rows[0]).toMatchObject({
      logged: 5.5, verified: 3, unverified: 2.5, sessions: 2, goal: 5,
      metLogged: true, metVerified: false, remaining: 0, percent: 100,
    });
    expect(rows[1]).toMatchObject({ logged: 6, verified: 6, metVerified: true });
    expect(rows[2]).toMatchObject({ logged: 0, remaining: 5, percent: 0, metLogged: false });
  });

  it("uses a member's override instead of the chapter goal", () => {
    const rows = weeklyProgress({
      weekStart: "2026-03-09", members, sessions, chapterGoal: 5,
      overrides: [{ member_id: "a", weekly_goal: 10 }, { member_id: "c", weekly_goal: 0 }],
    });
    expect(rows[0]).toMatchObject({ goal: 10, overridden: true, remaining: 4.5, metLogged: false, percent: 55 });
    expect(rows[2]).toMatchObject({ goal: 5, overridden: false });
  });

  it("has no goal when the chapter set none", () => {
    const rows = weeklyProgress({ weekStart: "2026-03-09", members, sessions, chapterGoal: null });
    expect(rows[0]).toMatchObject({ goal: 0, metLogged: false, remaining: 0, percent: 0 });
    expect(summarizeWeek(rows)).toMatchObject({ membersWithGoal: 0, logged: 11.5, verified: 9, unverified: 2.5 });
  });

  it("summarizes the chapter", () => {
    const rows = weeklyProgress({ weekStart: "2026-03-09", members, sessions, chapterGoal: 5 });
    expect(summarizeWeek(rows)).toMatchObject({ membersWithGoal: 3, membersMet: 2, membersBehind: 1 });
  });
});

describe("canVerifySession", () => {
  it("lets officers verify other members only", () => {
    expect(canVerifySession({ isOfficer: true, viewerUserId: "u1", sessionMemberUserId: "u2" })).toBe(true);
    expect(canVerifySession({ isOfficer: true, viewerUserId: "u1", sessionMemberUserId: "u1" })).toBe(false);
    expect(canVerifySession({ isOfficer: false, viewerUserId: "u1", sessionMemberUserId: "u2" })).toBe(false);
    expect(canVerifySession({ isOfficer: true, viewerUserId: "u1", sessionMemberUserId: null })).toBe(true);
  });
});
