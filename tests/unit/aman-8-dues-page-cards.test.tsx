// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/payments", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgId: "o1", userId: "u1", orgTimeZone: "America/Chicago" }) }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: () => false }) }));

import PaymentsPage from "@/app/(app)/payments/page";

const charge = {
  id: "p1", org_id: "o1", member_id: "m1", amount: 200, paid_amount: 0, status: "pending",
  due_date: "2027-02-01", late_fee: 0, parent_pay_token: "tok",
  payment_items: { title: "Spring dues", category: "dues" },
  member_profiles: { id: "m1", user_id: "u1", full_name: "Sam Lee", email: "sam@example.com" },
};
const summary = { charged: 200, collected: 0, outstanding: 200, overdueAmount: 0, overdueCharges: 0, membersOwing: 1, membersOverdue: 0, unappliedCredit: 0, collectionRate: 0 };

function stubApi(canPay: boolean) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = url.split("?")[0];
    const body: unknown =
      path === "/api/payments/status" ? { canPay, mode: canPay ? "live" : "off", step: canPay ? null : "platform", reason: canPay ? null : "Card payments aren't turned on yet." }
      : path === "/api/payments" ? [charge]
      : path === "/api/members" ? [charge.member_profiles]
      : path === "/api/payments/plans" ? []
      : path === "/api/finance/summary" ? { scope: "own", summary, members: [] }
      : {};
    return { ok: true, json: async () => body };
  }));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("member dues page and card payments", () => {
  it("shows no pay button anywhere while card payments are off", async () => {
    stubApi(false);
    render(<PaymentsPage />);
    expect(await screen.findByText("Card payments are off")).toBeTruthy();
    await screen.findByText("Spring dues");
    expect(screen.queryByRole("button", { name: /^Pay \$/ })).toBeNull();
  });

  it("shows the pay buttons once card payments are on", async () => {
    stubApi(true);
    render(<PaymentsPage />);
    await screen.findByText("Spring dues");
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Pay \$200/ }).length).toBeGreaterThan(0));
    expect(screen.queryByText("Card payments are off")).toBeNull();
  });
});
