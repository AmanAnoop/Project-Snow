import {
  ProviderRefusedError,
  type AccountStatus,
  type CheckoutInput,
  type CheckoutState,
  type PaymentProvider,
  type ProviderNotice,
  type RefundResult,
} from "@/lib/payments/types";

/**
 * A payment company that lives in memory, for tests. Nothing in the app picks
 * it (see provider.ts); a test hands it in. The extra methods act as the payer
 * and the bank.
 */
export class PretendProvider implements PaymentProvider {
  readonly name = "stripe";
  readonly mode = "test" as const;
  readonly refunds: Array<{ id: string; paymentRef: string; amountCents: number; key: string; status: "pending" | "succeeded" | "failed" }> = [];
  refuseRefunds = false;
  /** New refunds stay pending until `settleRefunds`. */
  holdRefunds = false;
  loseNextRefundAnswer = false;
  private readonly checkouts = new Map<string, CheckoutState>();

  constructor(private readonly accounts: Record<string, AccountStatus> = {}) {}

  // ── The payer and the bank ────────────────────────────────
  private change(id: string, change: Partial<CheckoutState>) {
    this.checkouts.set(id, { ...this.need(id), ...change });
  }
  paymentRef(id: string) { return `pay_${id}`; }
  pay(id: string, change: Partial<CheckoutState> = {}) { this.change(id, { status: "paid", paymentRef: this.paymentRef(id), ...change }); }
  startBankPayment(id: string) { this.change(id, { status: "processing", paymentRef: this.paymentRef(id) }); }
  failBankPayment(id: string) { this.change(id, { status: "failed" }); }
  settleRefunds(status: "succeeded" | "failed") {
    for (const refund of this.refunds.filter((r) => r.status === "pending")) {
      refund.status = status;
      if (status === "failed") this.addRefunded(refund.paymentRef, -refund.amountCents);
    }
  }
  private addRefunded(paymentRef: string, cents: number) {
    const paid = [...this.checkouts.values()].find((c) => c.paymentRef === paymentRef);
    if (paid) this.change(paid.id, { refundedCents: paid.refundedCents + cents });
  }
  dispute(id: string) { this.change(id, { disputed: true }); }
  /** A checkout this app has no record of. */
  addUnknown(state: Partial<CheckoutState> & { id: string }) {
    this.checkouts.set(state.id, {
      ref: null, status: "paid", amountCents: 100, paymentRef: this.paymentRef(state.id), destination: null, receiptUrl: null,
      refundedCents: 0, disputed: false, metadata: {}, createdAt: new Date().toISOString(), ...state,
    });
  }

  // ── The provider ──────────────────────────────────────────
  private need(id: string): CheckoutState {
    const found = this.checkouts.get(id);
    if (!found) throw new ProviderRefusedError(`No such checkout: ${id}`);
    return found;
  }

  async createCheckout(input: CheckoutInput) {
    const id = `cs_pretend_${this.checkouts.size + 1}`;
    this.checkouts.set(id, {
      id, ref: input.ref, status: "open", amountCents: input.amountCents, paymentRef: null, destination: input.accountId, receiptUrl: null,
      refundedCents: 0, disputed: false, metadata: { ...input.details, checkoutRef: input.ref, orgId: input.orgId, purpose: input.purpose }, createdAt: new Date().toISOString(),
    });
    return { id, url: `https://pretend.invalid/${id}` };
  }

  async getCheckout(id: string) { return { ...this.need(id) }; }

  async closeCheckout(id: string) {
    if (this.need(id).status === "open") this.change(id, { status: "expired" });
    return this.getCheckout(id);
  }

  async refund(input: { paymentRef: string; amountCents: number; key: string }): Promise<RefundResult> {
    if (this.refuseRefunds) throw new ProviderRefusedError("Refund refused");
    let refund = this.refunds.find((r) => r.key === input.key && r.status !== "failed");
    if (!refund) {
      refund = { id: `re_pretend_${this.refunds.length + 1}`, ...input, status: this.holdRefunds ? "pending" as const : "succeeded" as const };
      this.refunds.push(refund);
      this.addRefunded(input.paymentRef, input.amountCents);
    }
    if (this.loseNextRefundAnswer) {
      this.loseNextRefundAnswer = false;
      throw new Error("The connection dropped");
    }
    return { id: refund.id, status: refund.status === "succeeded" ? "succeeded" : "pending" };
  }

  async getAccount(accountId: string) {
    const account = this.accounts[accountId];
    if (!account) throw new ProviderRefusedError(`No such account: ${accountId}`);
    return account;
  }

  readNotice(body: string, signature: string): ProviderNotice {
    if (signature !== "pretend") throw new Error("Bad signature");
    return JSON.parse(body) as ProviderNotice;
  }

  async listCheckouts(since: Date) {
    return [...this.checkouts.values()].filter((c) => c.createdAt >= since.toISOString());
  }
}
