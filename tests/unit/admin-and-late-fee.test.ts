import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isPlatformAdminUser } from "@/lib/platform-admin";
import { isCampusInScope, isUniversityAdminUser } from "@/lib/university-admin";
import { lateFeeDue, pacificToday } from "@/lib/payment-checkout";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("admin allowlists", () => {
  afterEach(() => {
    delete process.env.PLATFORM_ADMIN_EMAILS;
    delete process.env.UNIVERSITY_ADMIN_EMAILS;
  });

  it("an allowlisted address only counts once it is confirmed", () => {
    process.env.PLATFORM_ADMIN_EMAILS = "boss@example.com";
    process.env.UNIVERSITY_ADMIN_EMAILS = "dean@example.edu";
    expect(isPlatformAdminUser({ email: "boss@example.com", email_confirmed_at: null })).toBe(false);
    expect(isPlatformAdminUser({ email: "boss@example.com", email_confirmed_at: "2026-01-01" })).toBe(true);
    expect(isPlatformAdminUser({ email: "other@example.com", email_confirmed_at: "2026-01-01" })).toBe(false);
    expect(isPlatformAdminUser(null)).toBe(false);
    expect(isUniversityAdminUser({ email: "dean@example.edu", email_confirmed_at: null })).toBe(false);
    expect(isUniversityAdminUser({ email: "dean@example.edu", email_confirmed_at: "2026-01-01" })).toBe(true);
  });

  it("no page or API route decides access from the bare email check", () => {
    const offenders = files("app").filter((f) => /isPlatformAdminEmail|isUniversityAdminEmail/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("a university admin sees nothing without a campus list, and never an organization with no campus", () => {
    expect(isCampusInScope("State U", [])).toBe(false);
    expect(isCampusInScope(null, ["State U"])).toBe(false);
    expect(isCampusInScope("Other U", ["State U"])).toBe(false);
    expect(isCampusInScope("State U", ["State U"])).toBe(true);
  });
});

describe("late fee timing", () => {
  const row = { amount: 100, paid_amount: 0, late_fee: 25, due_date: "2026-03-10" };

  it("uses the Pacific calendar date", () => {
    // 06:00 UTC on the 11th (when the daily job runs) is still the 10th in California.
    expect(pacificToday(new Date("2026-03-11T06:00:00Z"))).toBe("2026-03-10");
  });

  it("an early 'overdue' status does not add the fee on the due date", () => {
    expect(lateFeeDue({ ...row, status: "overdue" }, new Date("2026-03-11T06:00:00Z"))).toBe(0);
  });

  it("the fee applies from the next Pacific day", () => {
    expect(lateFeeDue({ ...row, status: "overdue" }, new Date("2026-03-11T08:30:00Z"))).toBe(25);
  });

  it("a charge with no due date follows its status", () => {
    expect(lateFeeDue({ ...row, due_date: null, status: "overdue" })).toBe(25);
    expect(lateFeeDue({ ...row, due_date: null, status: "pending" })).toBe(0);
  });
});
