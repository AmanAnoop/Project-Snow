/** What the app needs from any company that takes card and bank payments. */

export type PaymentMode = "off" | "test" | "live";

export type CheckoutStatus = "open" | "processing" | "paid" | "failed" | "expired";

export interface CheckoutInput {
  /** Our own id for this checkout (payment_checkouts.id). */
  ref: string;
  orgId: string;
  /** The chapter's own merchant account. Always required: nothing is collected centrally. */
  accountId: string;
  amountCents: number;
  title: string;
  purpose: "dues" | "rehearsal" | "donation";
  email?: string;
  /** Kept with the checkout page and handed back by `getCheckout`. */
  details?: Record<string, string>;
  /** Path inside the app to come back to. */
  returnPath: string;
  /** Where the request came from, when the app's address is not set. */
  origin?: string;
}

export interface CheckoutState {
  id: string;
  ref: string | null;
  status: CheckoutStatus;
  amountCents: number;
  /** The provider's id for the payment itself, once there is one. */
  paymentRef: string | null;
  /** The account the money went to. */
  destination: string | null;
  receiptUrl: string | null;
  refundedCents: number;
  disputed: boolean;
  metadata: Record<string, string>;
  createdAt: string;
}

/** Only "succeeded" means the money went back. A pending refund can still fail. */
export interface RefundResult {
  id: string;
  status: "succeeded" | "pending";
}

export interface AccountStatus {
  chargesEnabled: boolean;
  detailsSubmitted: boolean;
}

export type ProviderNotice = { id: string; livemode: boolean } & (
  | { type: "checkout"; checkoutId: string }
  | { type: "dispute"; state: "opened" | "won" | "lost"; paymentRef: string; amountCents: number }
  | { type: "account"; accountId: string; chargesEnabled: boolean; detailsSubmitted: boolean }
  | { type: "other" }
);

export interface PaymentProvider {
  readonly name: string;
  readonly mode: Exclude<PaymentMode, "off">;
  createCheckout(input: CheckoutInput): Promise<{ id: string; url: string }>;
  getCheckout(id: string): Promise<CheckoutState>;
  /** Closes the page if nobody has paid on it yet, and says how it ended up. */
  closeCheckout(id: string): Promise<CheckoutState>;
  /**
   * The same `key` never refunds twice, so asking again is how to find out
   * whether a pending refund has finished. Throws ProviderRefusedError when
   * the answer is a clear no.
   */
  refund(input: { paymentRef: string; amountCents: number; key: string }): Promise<RefundResult>;
  getAccount(accountId: string): Promise<AccountStatus>;
  /** Checks the signature and reads what the provider is telling us. */
  readNotice(body: string, signature: string): ProviderNotice;
  /** Every checkout page created since then. */
  listCheckouts(since: Date): Promise<CheckoutState[]>;
}

/** The provider said no and nothing happened. Any other error leaves it unknown. */
export class ProviderRefusedError extends Error {}
