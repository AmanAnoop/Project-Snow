"use client";

import { useEffect, useRef, useState } from "react";
import { isPastDue, lateFeeDue } from "@/lib/payment-checkout";
import Link from "next/link";
import { Copy, CreditCard, DollarSign, RotateCcw, X } from "lucide-react";
import toast from "react-hot-toast";
import { Badge, Button, Card, ConfirmDialog, Modal, Select, Input } from "@/components/ui";
import { ReceiptList } from "@/components/payments/receipt-list";
import type { PaymentWithMember } from "@/components/payments/payment-list";
import { mutate } from "@/lib/client/mutate";
import { formatCurrency, formatDate } from "@/lib/utils";

interface PaymentDetailModalProps {
  /** The chapter's, which decides when a charge is late. */
  timeZone: string;
  open: boolean;
  onClose: () => void;
  orgId: string | null;
  payment: PaymentWithMember | null;
  onRefresh?: () => void;
  canManage?: boolean;
  /** Card payments work in this chapter. Undefined while that is still being checked. */
  cardsOn?: boolean;
}

const STATUS_WORDS: Record<string, string> = { pending: "Due", failed: "Due", partial: "Part paid", overdue: "Overdue", paid: "Paid", waived: "Waived", refunded: "Refunded", cancelled: "Cancelled" };

export function PaymentDetailModal({ timeZone, open, onClose, orgId, payment, onRefresh, canManage = false, cardsOn }: PaymentDetailModalProps) {
  const [loading, setLoading] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundBy, setRefundBy] = useState<"card" | "hand">("hand");
  const refundKey = useRef("");
  const [manualForm, setManualForm] = useState({ amount: "", method: "cash", notes: "" });
  const [lateFeeInput, setLateFeeInput] = useState("");

  // One per opened form, so sending it twice logs one payment.
  const requestKey = useRef("");
  const paymentId = payment?.id;
  useEffect(() => {
    if (!open) return;
    requestKey.current = crypto.randomUUID();
    setManualForm({ amount: "", method: "cash", notes: "" });
    setLateFeeInput("");
  }, [open, paymentId]);

  if (!payment) return null;
  const p: PaymentWithMember = payment;


  const unpaid = ["pending", "overdue", "partial", "failed"].includes(p.status);
  const hadCard = Boolean(p.stripe_payment_intent_id);
  const byCard = hadCard && refundBy === "card";

  async function copyParentLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/pay/${p.parent_pay_token}`);
      toast.success("Parent payment link copied");
    } catch {
      toast.error("Your browser didn't let us copy the link.");
    }
  }

  async function payWithStripe() {
    setLoading(true);
    const r = await mutate<{ url: string }>("/api/stripe/checkout", { body: { paymentId: p.id, email: p.member_profiles?.email } }, { failure: "The payment page didn't open. Nothing was charged." });
    setLoading(false);
    if (r.ok) window.location.href = r.data.url;
  }

  async function logManualPayment() {
    if (!orgId || !manualForm.amount) return;
    setLoading(true);
    const r = await mutate("/api/payments/manual", {
      body: { orgId, paymentId: p.id, ...manualForm, amount: parseFloat(manualForm.amount), requestKey: requestKey.current },
    }, { success: "Payment logged. The receipt is on the charge.", failure: "The payment wasn't logged. Try again." });
    setLoading(false);
    if (!r.ok) return;
    onRefresh?.();
    onClose();
  }

  async function saveLateFee() {
    if (!orgId) return;
    setLoading(true);
    const r = await mutate("/api/payments/late-fee", { body: { orgId, paymentId: p.id, lateFee: parseFloat(lateFeeInput) } }, { success: "Late fee updated", failure: "The late fee wasn't saved. Try again." });
    setLoading(false);
    if (r.ok) onRefresh?.();
  }

  async function refund() {
    const r = await mutate<{ refunded: number; pending?: boolean; message?: string }>("/api/payments/refund", { body: { paymentId: p.id, orgId, stripeRefund: byCard, requestKey: refundKey.current } }, { silent: true, failure: "The refund didn't go through." });
    if (!r.ok) return r.error;
    if (r.data.pending) toast(r.data.message ?? "The refund is not confirmed yet.", { duration: 8000 });
    else toast.success(`${formatCurrency(r.data.refunded)} refunded`);
    onRefresh?.();
  }

  const remaining = Math.max(0, Number(p.amount) - Number(p.paid_amount));
  const lateFeeAmount = Number(p.late_fee ?? 0);
  const duePast = isPastDue(p.due_date ? String(p.due_date) : null, timeZone);
  const checkoutTotal = remaining + lateFeeDue({
    amount: Number(p.amount),
    paid_amount: Number(p.paid_amount),
    status: String(p.status),
    due_date: p.due_date ? String(p.due_date) : null,
    late_fee: lateFeeAmount,
  }, timeZone);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Payment details"
      description={`${p.member_profiles?.full_name ?? "Member"} · ${formatCurrency(remaining)} remaining`}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} icon={<X size={14} />}>Close</Button>
          {unpaid && !p.processing && cardsOn && (
            <Button onClick={payWithStripe} loading={loading} icon={<CreditCard size={14} />}>
              Pay with card
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {unpaid && !p.processing && cardsOn === false && (
          <p className="m-0 rounded-control bg-bg-subtle p-3 text-sm text-foreground">
            {canManage
              ? "Card payments are off. Log cash, check or Venmo payments below."
              : "Card payments are off for this chapter right now. Pay your treasurer by cash or check and they will log it."}
          </p>
        )}
        <div className="grid sm:grid-cols-3 gap-3">
          <Card padding="sm">
            <p className="text-xs text-muted-foreground">Amount</p>
            <p className="text-lg font-bold">{formatCurrency(Number(p.amount))}</p>
          </Card>
          <Card padding="sm">
            <p className="text-xs text-muted-foreground">Paid</p>
            <p className="text-lg font-bold text-green-600">{formatCurrency(Number(p.paid_amount))}</p>
          </Card>
          <Card padding="sm">
            <p className="text-xs text-muted-foreground">Remaining</p>
            <p className={`text-lg font-bold ${remaining > 0 ? "text-red-500" : "text-green-600"}`}>{formatCurrency(remaining)}</p>
          </Card>
        </div>

        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="text-sm text-muted-foreground">
            <p>Due: <span className="text-foreground">{p.due_date ? formatDate(p.due_date) : "—"}</span></p>
            <p>Status: <span className="text-foreground">{p.processing ? "Bank payment processing" : STATUS_WORDS[p.status] ?? p.status}</span></p>
          </div>
          <Badge
            label={p.processing ? "Processing" : STATUS_WORDS[p.status] ?? p.status}
            color={p.processing ? "yellow" : p.status === "paid" ? "green" : p.status === "overdue" ? "red" : p.status === "pending" ? "yellow" : "gray"}
            dot
          />
        </div>


        {p.processing && (
          <p className="m-0 text-sm text-muted-foreground">A bank payment is on its way. It counts once the bank clears it, usually within a few days.</p>
        )}

        {orgId && <ReceiptList orgId={orgId} paymentId={p.id} />}

        {duePast && (lateFeeAmount > 0 || canManage) && (
          <Card padding="sm">
            <p className="text-xs text-muted-foreground">Late fee</p>
            <p className="text-sm font-semibold">{formatCurrency(lateFeeAmount)}</p>
            {canManage && p.status !== "paid" && (
              <div className="flex gap-2 mt-2 items-end">
                <Input
                  label="Set late fee ($)"
                  type="number"
                  value={lateFeeInput}
                  onChange={(e) => setLateFeeInput(e.target.value)}
                  placeholder={String(lateFeeAmount || "25")}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  loading={loading}
                  disabled={!orgId || !lateFeeInput}
                  onClick={saveLateFee}
                >
                  Save
                </Button>
              </div>
            )}
            {checkoutTotal > remaining && (
              <p className="text-xs text-muted-foreground mt-1">
                Checkout total includes late fee: {formatCurrency(checkoutTotal)}
              </p>
            )}
          </Card>
        )}

        <div className="flex gap-2 flex-wrap">
          {p.parent_pay_token && unpaid && (
            <Button variant="secondary" size="sm" onClick={copyParentLink} icon={<Copy size={14} />}>
              Copy parent link
            </Button>
          )}

          {canManage && Number(p.paid_amount) > 0 && (
            <Button
              size="sm"
              variant="secondary"
              icon={<RotateCcw size={14} />}
              loading={loading}
              onClick={() => {
                refundKey.current = crypto.randomUUID();
                setRefundBy(hadCard ? "card" : "hand");
                setRefundOpen(true);
              }}
            >
              Refund
            </Button>
          )}
          <Link href="/payments/plan">
            <Button variant="secondary" size="sm" icon={<DollarSign size={14} />}>
              Payment plans
            </Button>
          </Link>
        </div>

        {canManage && (
        <Card>
          <div className="flex items-center justify-between mb-2">
            <p className="text-sm font-semibold">Log cash/check/Venmo</p>
            <p className="text-xs text-muted-foreground">Treasurer use</p>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <Input
              label="Amount"
              type="number"
              value={manualForm.amount}
              onChange={(e) => setManualForm({ ...manualForm, amount: e.target.value })}
              placeholder={String(remaining)}
            />
            <Select
              label="Method"
              value={manualForm.method}
              onChange={(e) => setManualForm({ ...manualForm, method: e.target.value })}
              options={[{ value: "cash", label: "Cash" }, { value: "check", label: "Check" }, { value: "venmo", label: "Venmo/Zelle" }]}
            />
            <Input
              label="Notes"
              value={manualForm.notes}
              onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })}
              placeholder="Optional"
            />
          </div>
          <div className="mt-3">
            <Button onClick={logManualPayment} loading={loading} disabled={!manualForm.amount || !orgId}>
              Log payment
            </Button>
          </div>
        </Card>
        )}
      </div>
      <ConfirmDialog
        open={refundOpen}
        onClose={() => setRefundOpen(false)}
        danger
        title={byCard ? "Refund this card payment?" : "Record a refund?"}
        description={byCard
          ? "The latest card payment goes back to whoever paid it, and the charge is updated. This can't be undone."
          : `This records that you gave back ${formatCurrency(Number(p.paid_amount))} in person. It does not send any money.`}
        confirmLabel={byCard ? "Refund payment" : "Record refund"}
        onConfirm={refund}
      >
        {hadCard && (
          <Select
            label="How the money goes back"
            value={refundBy}
            onChange={(e) => { refundKey.current = crypto.randomUUID(); setRefundBy(e.target.value as "card" | "hand"); }}
            options={[{ value: "card", label: "To the card or bank that paid" }, { value: "hand", label: "I gave it back in person" }]}
          />
        )}
      </ConfirmDialog>
    </Modal>
  );
}