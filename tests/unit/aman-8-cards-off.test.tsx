// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CardPaymentsNotice } from "@/components/payments/card-payments-notice";
import { PaymentDetailModal } from "@/components/payments/payment-detail-modal";
import { PaymentList, type PaymentWithMember } from "@/components/payments/payment-list";

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

afterEach(cleanup);

function charge(over: Partial<PaymentWithMember> = {}): PaymentWithMember {
  return {
    id: "p1", org_id: "o1", member_id: "m1", amount: 200, paid_amount: 0, status: "pending",
    due_date: "2027-02-01", late_fee: 0, parent_pay_token: "tok",
    payment_items: { title: "Spring dues", category: "dues" },
    member_profiles: { id: "m1", full_name: "Sam Lee", email: "sam@example.com" },
    ...over,
  } as unknown as PaymentWithMember;
}

const payButton = () => screen.queryByRole("button", { name: /^Pay \$/ });

describe("card payments off: no pay button", () => {
  it.each([true, false])("the charge list shows no pay button (own view %s)", (ownView) => {
    render(<PaymentList timeZone="America/Chicago" ownView={ownView} payments={[charge(), charge({ id: "p2", status: "overdue" })]} stripeCheckoutEnabled={false} onPayStripe={vi.fn()} onCopyParentLink={vi.fn()} />);
    expect(payButton()).toBeNull();
    expect(screen.getAllByRole("button", { name: "Copy link for a parent" })).toHaveLength(2);
  });

  it("the charge list shows the pay button only when cards are on", () => {
    render(<PaymentList timeZone="America/Chicago" ownView payments={[charge()]} stripeCheckoutEnabled onPayStripe={vi.fn()} />);
    expect(payButton()?.textContent).toBe("Pay $200");
  });

  it("a member's charge details say cards are off and show no pay button", () => {
    render(<PaymentDetailModal timeZone="America/Chicago" open onClose={vi.fn()} orgId="o1" payment={charge()} cardsOn={false} />);
    expect(screen.queryByRole("button", { name: "Pay with card" })).toBeNull();
    expect(screen.getByText("Card payments are off for this chapter right now. Pay your treasurer by cash or check and they will log it.")).toBeTruthy();
  });

  it("an officer's charge details point to logging cash or checks", () => {
    render(<PaymentDetailModal timeZone="America/Chicago" open onClose={vi.fn()} orgId="o1" payment={charge()} canManage cardsOn={false} />);
    expect(screen.queryByRole("button", { name: "Pay with card" })).toBeNull();
    expect(screen.getByText("Card payments are off. Log cash, check or Venmo payments below.")).toBeTruthy();
  });

  it("charge details show the pay button when cards are on, and no off line", () => {
    render(<PaymentDetailModal timeZone="America/Chicago" open onClose={vi.fn()} orgId="o1" payment={charge()} cardsOn />);
    expect(screen.getByRole("button", { name: "Pay with card" })).toBeTruthy();
    expect(screen.queryByText(/Card payments are off/)).toBeNull();
  });

  it("charge details say nothing about cards while the status is still loading", () => {
    render(<PaymentDetailModal timeZone="America/Chicago" open onClose={vi.fn()} orgId="o1" payment={charge()} />);
    expect(screen.queryByRole("button", { name: "Pay with card" })).toBeNull();
    expect(screen.queryByText(/Card payments are off/)).toBeNull();
  });

  it("a charge that is processing shows no pay button and no off line", () => {
    render(<PaymentDetailModal timeZone="America/Chicago" open onClose={vi.fn()} orgId="o1" payment={charge({ processing: true })} cardsOn={false} />);
    expect(screen.queryByRole("button", { name: "Pay with card" })).toBeNull();
    expect(screen.queryByText(/Card payments are off/)).toBeNull();
  });

  it("a paid charge says nothing about cards", () => {
    render(<PaymentDetailModal timeZone="America/Chicago" open onClose={vi.fn()} orgId="o1" payment={charge({ status: "paid", paid_amount: 200 })} cardsOn={false} />);
    expect(screen.queryByText(/Card payments are off/)).toBeNull();
  });

  it("the dues page notice says plainly that cards are off, for members and officers", () => {
    const cards = { canPay: false, mode: "off" as const, step: "platform", reason: "Card payments aren't turned on yet." };
    const { rerender } = render(<CardPaymentsNotice cards={cards} />);
    expect(screen.getByText("Card payments are off")).toBeTruthy();
    expect(screen.getByText(/Pay your treasurer by cash or check/)).toBeTruthy();
    rerender(<CardPaymentsNotice cards={cards} canManage />);
    expect(screen.getByText(/logging cash or checks all work/)).toBeTruthy();
  });

  it("an unclear card status counts as off", () => {
    render(<CardPaymentsNotice cards={{ canPay: false, mode: "off", step: "error", reason: "We couldn't check card payments. Try again in a minute." }} />);
    expect(screen.getByText("Card payments are off")).toBeTruthy();
  });
});
