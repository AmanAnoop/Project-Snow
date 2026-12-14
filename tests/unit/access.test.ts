import { describe, expect, it } from "vitest";
import { can, type RoleName } from "@/lib/permissions";
import { canManageStripeConnect, canViewFinancePage, isFinanceOfficerRole } from "@/lib/finance-access";

describe("role permissions", () => {
  it("a general member cannot touch money, roster edits or mass messaging", () => {
    for (const permission of ["manage_payments", "manage_budget", "edit_roster", "send_mass_texts", "manage_org_settings", "admin"] as const) {
      expect(can("general_member", permission), permission).toBe(false);
    }
  });

  it("an owner and a president can do all of those", () => {
    for (const role of ["owner", "president"] as RoleName[]) {
      for (const permission of ["manage_payments", "manage_budget", "edit_roster", "send_mass_texts"] as const) {
        expect(can(role, permission), `${role}:${permission}`).toBe(true);
      }
    }
  });

  it("a treasurer manages payments and budget", () => {
    expect(can("treasurer", "manage_payments")).toBe(true);
    expect(can("treasurer", "manage_budget")).toBe(true);
  });

  it("an unknown role has no permissions", () => {
    expect(can("not_a_role" as RoleName, "view_roster")).toBe(false);
  });
});

describe("finance access", () => {
  it("limits finance officers to owner, president, vice president, treasurer", () => {
    expect(["owner", "president", "vice_president", "treasurer"].every(isFinanceOfficerRole)).toBe(true);
    expect(["social_chair", "general_member", "advisor", null, undefined, ""].some(isFinanceOfficerRole)).toBe(false);
  });

  it("lets only finance officers and advisors manage the Stripe payout account", () => {
    expect(canManageStripeConnect("treasurer")).toBe(true);
    expect(canManageStripeConnect("advisor")).toBe(true);
    expect(canManageStripeConnect("social_chair")).toBe(false);
    expect(canManageStripeConnect("general_member")).toBe(false);
    expect(canManageStripeConnect(null)).toBe(false);
  });

  it("hides the finance page from general members and signed-out roles", () => {
    expect(canViewFinancePage("general_member")).toBe(false);
    expect(canViewFinancePage(null)).toBe(false);
    expect(canViewFinancePage("treasurer")).toBe(true);
  });
});
