import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isPlatformAdminUser } from "@/lib/platform-admin";
import { isCampusInScope, isUniversityAdminUser } from "@/lib/university-admin";
import { lateFeeDue, timeZoneFromPayment } from "@/lib/payment-checkout";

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

  // Due March 10. The day ends at 04:00 UTC in New York and 07:00 UTC in Los Angeles (summer time).
  it.each([
    ["America/New_York", "2026-03-11T03:59:59Z", "2026-03-11T04:00:00Z"],
    ["America/Chicago", "2026-03-11T04:59:59Z", "2026-03-11T05:00:00Z"],
    ["America/Los_Angeles", "2026-03-11T06:59:59Z", "2026-03-11T07:00:00Z"],
    ["Pacific/Honolulu", "2026-03-11T09:59:59Z", "2026-03-11T10:00:00Z"],
  ])("in %s the fee starts at the chapter's own midnight, whatever the status says", (zone, before, after) => {
    for (const status of ["pending", "overdue"]) {
      expect(lateFeeDue({ ...row, status }, zone, new Date(before))).toBe(0);
      expect(lateFeeDue({ ...row, status }, zone, new Date(after))).toBe(25);
    }
  });

  it("goes by the default zone when the chapter's can't be read", () => {
    expect(lateFeeDue({ ...row, status: "pending" }, "Not/AZone", new Date("2026-03-11T04:59:59Z"))).toBe(0);
    expect(lateFeeDue({ ...row, status: "pending" }, "", new Date("2026-03-11T05:00:00Z"))).toBe(25);
  });

  it("reads the zone from a charge loaded with its chapter", () => {
    const charge = (organizations: unknown) => timeZoneFromPayment({ organizations } as never);
    expect(charge({ name: "A", timezone: "America/New_York" })).toBe("America/New_York");
    expect(charge([{ name: "A", timezone: "America/Denver" }])).toBe("America/Denver");
    expect(charge(null)).toBe("America/Chicago");
  });

  it("a charge with no due date follows its status", () => {
    expect(lateFeeDue({ ...row, due_date: null, status: "overdue" }, "America/Chicago")).toBe(25);
    expect(lateFeeDue({ ...row, due_date: null, status: "pending" }, "America/Chicago")).toBe(0);
  });
});
