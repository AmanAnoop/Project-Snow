"use client";

import Link from "next/link";

import { useState, useEffect, useCallback } from "react";
import { DollarSign, Plus, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  ActionMenu, Button, EmptyState,
  Input, Modal, PageHeader, Select,
} from "@/components/ui";
import { downloadCsv, formatCurrency } from "@/lib/utils";
import { PaymentList, type PaymentWithMember } from "@/components/payments/payment-list";
import type { MemberProfile } from "@/types";
import { PaymentDetailModal } from "@/components/payments/payment-detail-modal";
import { MemberDuesTable, buildMemberDuesRows } from "@/components/payments/member-dues-table";
import { HardshipReviewPanel } from "@/components/payments/hardship-review-panel";
import { StripeDestinationBanner } from "@/components/payments/stripe-destination-banner";
import { StripeReconciliationPanel } from "@/components/payments/stripe-reconciliation-panel";
import { ReminderComposerModal } from "@/components/payments/reminder-composer-modal";
import { can } from "@/lib/permissions";
import { useOrg } from "@/hooks/use-org";

export default function PaymentsPage() {
  const router = useRouter();
  const { orgId, userId, role: myRole } = useOrg();
  const [payments, setPayments] = useState<PaymentWithMember[]>([]);
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [planCount, setPlanCount] = useState(0);
  const [paymentPlans, setPaymentPlans] = useState<Array<{
    payment_id: string;
    installments: number;
    schedule: Array<{ due_date?: string; status?: string }>;
    payments?: { member_id?: string | null } | null;
  }>>([]);
  const [loading, setLoading] = useState(true);
  const [myMemberId, setMyMemberId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [charge, setCharge] = useState({ title: "", amount: "", category: "dues", dueDate: "", lateFee: "", recurring: false, recurringInterval: "semesterly" });
  const [manualOpen, setManualOpen] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState<PaymentWithMember | null>(null);
  const [manualForm, setManualForm] = useState({ paymentId: "", amount: "", method: "cash", notes: "" });
  const [reminderOpen, setReminderOpen] = useState(false);
  const [stripeCheckoutEnabled, setStripeCheckoutEnabled] = useState(false);

  const loadPayments = useCallback(async (oid: string) => {
    setLoading(true);
    const [paymentsRes, memberRes, plansRes] = await Promise.all([
      fetch(`/api/payments?org_id=${encodeURIComponent(oid)}`),
      fetch(`/api/members?org_id=${encodeURIComponent(oid)}&scope=roster`),
      fetch(`/api/payments/plans?org_id=${encodeURIComponent(oid)}`),
    ]);
    if (paymentsRes.ok) {
      setPayments((await paymentsRes.json()) as PaymentWithMember[]);
    } else {
      const err = await paymentsRes.json().catch(() => ({}));
      toast.error(err.error ?? "Failed to load payments");
    }
    if (memberRes.ok) setMembers((await memberRes.json()) as MemberProfile[]);
    if (plansRes.ok) {
      const plans = await plansRes.json();
      const list = Array.isArray(plans) ? plans : [];
      setPlanCount(list.length);
      setPaymentPlans(list);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!orgId || !userId) return;
    loadPayments(orgId);
  }, [orgId, userId, loadPayments]);

  useEffect(() => {
    if (!orgId) {
      setStripeCheckoutEnabled(false);
      return;
    }
    fetch(`/api/stripe/connect?org_id=${orgId}`)
      .then((r) => r.json())
      .then((d) => setStripeCheckoutEnabled(Boolean(d.chargesEnabled)))
      .catch(() => setStripeCheckoutEnabled(false));
  }, [orgId]);

  useEffect(() => {
    if (!userId) return;
    const me = members.find((m) => m.user_id === userId);
    setMyMemberId(me?.id ?? null);
  }, [userId, members]);

  const canViewAll = can(myRole, "view_payments") || can(myRole, "manage_payments") || can(myRole, "manage_budget");
  const canManage = can(myRole, "manage_payments");

  const visiblePayments = canViewAll
    ? payments
    : payments.filter((p) => p.member_id === myMemberId);

  const totalExpected = visiblePayments.reduce((s, p) => s + Number(p.amount), 0);
  const totalCollected = visiblePayments.reduce((s, p) => s + Number(p.paid_amount), 0);
  const overdue = visiblePayments.filter((p) => p.status === "overdue");

  async function createCharge() {
    if (!orgId || !charge.title || !charge.amount) return;
    const res = await fetch("/api/payments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        title: charge.title,
        amount: charge.amount,
        category: charge.category,
        dueDate: charge.dueDate,
        lateFee: charge.lateFee,
        recurring: charge.recurring,
        recurringInterval: charge.recurringInterval,
      }),
    });
    if (res.ok) {
      toast.success("Charge created");
      setCreateOpen(false);
      setCharge({ title: "", amount: "", category: "dues", dueDate: "", lateFee: "", recurring: false, recurringInterval: "semesterly" });
      loadPayments(orgId);
    } else toast.error("Failed to create charge");
  }


  async function logManualPayment() {
    if (!orgId || !manualForm.paymentId || !manualForm.amount) return;
    const res = await fetch("/api/payments/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, ...manualForm, amount: parseFloat(manualForm.amount) }),
    });
    if (res.ok) {
      toast.success("Payment logged");
      setManualOpen(false);
      setManualForm({ paymentId: "", amount: "", method: "cash", notes: "" });
      loadPayments(orgId);
    } else {
      const err = await res.json();
      toast.error(err.error ?? "Failed");
    }
  }

  function copyParentLink(p: PaymentWithMember) {
    const token = (p as PaymentWithMember & { parent_pay_token?: string }).parent_pay_token;
    const url = `${window.location.origin}/pay/${token ?? p.id}`;
    navigator.clipboard.writeText(url);
    toast.success("Parent payment link copied");
  }

  function exportPayments() {
    downloadCsv("payments.csv", visiblePayments.map((p) => ({
      Member: p.member_profiles?.full_name ?? "—",
      Email: p.member_profiles?.email ?? "—",
      Amount: p.amount,
      "Paid Amount": p.paid_amount,
      Status: p.status,
      "Due Date": p.due_date ?? "",
      "Paid At": p.paid_at ?? "",
      Method: p.method,
    })));
  }

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Dues & Payments"
        description={canViewAll ? "Who owes what, and what has come in." : "Your charges and payment history."}
        action={
          <div className="payments-action-bar">
            {canManage && (
              <Button size="sm" icon={<Plus size={14} />} onClick={() => setCreateOpen(true)}>
                New charge
              </Button>
            )}
            {canManage && (
              <Button variant="secondary" size="sm" icon={<Send size={14} />} onClick={() => setReminderOpen(true)}>
                Send reminders
              </Button>
            )}
            <ActionMenu
              label="More"
              variant="secondary"
              items={[
                ...(canManage ? [{ label: "Log cash or check", onClick: () => setManualOpen(true) }] : []),
                { label: "Payment plans", onClick: () => router.push("/payments/plan") },
                { label: "Request hardship help", onClick: () => router.push("/payments/hardship") },
                { label: "Reimbursements", onClick: () => router.push("/reimbursements") },
                ...(can(myRole, "manage_budget") || can(myRole, "view_payments")
                  ? [{ label: "Budget", onClick: () => router.push("/finance") }]
                  : []),
                { label: "Export (CSV)", onClick: exportPayments },
              ]}
            />
          </div>
        }
      />

      {canViewAll && (
        <dl className="m-0 grid grid-cols-3 overflow-hidden rounded-[10px] border border-border bg-card">
          {[
            { label: "Outstanding", value: loading ? "—" : formatCurrency(Math.max(0, totalExpected - totalCollected)), tone: undefined },
            {
              label: "Collected",
              value: loading ? "—" : formatCurrency(totalCollected),
              sub: totalExpected > 0 ? `${Math.round((totalCollected / totalExpected) * 100)}% of ${formatCurrency(totalExpected)}` : undefined,
            },
            { label: "Overdue", value: loading ? "—" : String(overdue.length), sub: overdue.length === 1 ? "charge" : "charges", tone: overdue.length > 0 ? "var(--color-error)" : undefined },
          ].map((stat, index) => (
            <div key={stat.label} className={`min-w-0 px-3 py-3 sm:px-5 sm:py-4 ${index > 0 ? "border-l border-border" : ""}`}>
              <dt className="text-[12px] font-medium text-muted">{stat.label}</dt>
              <dd className="m-0 mt-1 truncate text-[20px] font-semibold leading-7 sm:text-[24px]" style={{ color: stat.tone }}>
                {stat.value}
              </dd>
              {stat.sub && <dd className="m-0 truncate text-[12px] text-muted">{stat.sub}</dd>}
            </div>
          ))}
        </dl>
      )}

      {orgId && (
        <StripeDestinationBanner orgId={orgId} canManage={canManage} />
      )}

      {canManage && <HardshipReviewPanel orgId={orgId} />}

      {canViewAll ? (
        <>
          <section aria-labelledby="member-dues-title">
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h2 id="member-dues-title" className="m-0 text-[15px] font-semibold text-foreground">Member dues</h2>
              {planCount > 0 && (
                <Link href="/payments/plan" className="text-[13px] text-muted">
                  {planCount} active payment plan{planCount !== 1 ? "s" : ""}
                </Link>
              )}
            </div>
            {loading ? (
              <PaymentList payments={[]} loading />
            ) : (
              <MemberDuesTable
                rows={buildMemberDuesRows(members, visiblePayments, paymentPlans)}
                onSelectMember={(memberId) => {
                  const payment = visiblePayments.find((p) => p.member_id === memberId);
                  if (payment) setSelectedPayment(payment);
                }}
              />
            )}
          </section>
          {orgId && canManage && <StripeReconciliationPanel orgId={orgId} />}
        </>
      ) : (
        <>
          {!loading && visiblePayments.length > 0 && (() => {
            const owed = Math.max(0, totalExpected - totalCollected);
            return (
              <div className="rounded-[10px] border border-border bg-card px-4 py-4 sm:px-5">
                <p className="m-0 text-[13px] font-medium text-muted">{owed > 0 ? "You owe" : "You are all paid up"}</p>
                <p className="m-0 mt-1 text-[28px] font-semibold leading-[34px]" style={{ color: overdue.length > 0 ? "var(--color-error)" : undefined }}>
                  {formatCurrency(owed)}
                </p>
                {overdue.length > 0 && (
                  <p className="m-0 mt-1 text-[13px] text-muted">
                    {overdue.length} {overdue.length === 1 ? "charge is" : "charges are"} past due.
                  </p>
                )}
              </div>
            );
          })()}
          {loading ? (
            <PaymentList payments={[]} loading />
          ) : visiblePayments.length === 0 ? (
            <EmptyState icon={<DollarSign size={24} />} title="No payments" description="Your payment history will appear here." />
          ) : (
            <PaymentList
              ownView
              payments={visiblePayments}
              stripeCheckoutEnabled={stripeCheckoutEnabled}
              onSelect={(p) => setSelectedPayment(p)}
              onCopyParentLink={copyParentLink}
              onPayStripe={async (p) => {
                const res = await fetch("/api/stripe/checkout", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ paymentId: p.id, email: p.member_profiles?.email }),
                });
                const data = await res.json();
                if (data.url) window.open(data.url, "_blank");
                else toast.error(data.error ?? "Could not start checkout");
              }}
            />
          )}
        </>
      )}

      {/* Create charge modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create charge"
        description="Adds this charge for every active member."
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={createCharge} disabled={!charge.title || !charge.amount}>Create</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            label="Title"
            placeholder="e.g. Spring semester dues"
            value={charge.title}
            onChange={(e) => setCharge({ ...charge, title: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Amount ($)"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              placeholder="150.00"
              value={charge.amount}
              onChange={(e) => setCharge({ ...charge, amount: e.target.value })}
            />
            <Input
              label="Due date"
              type="date"
              value={charge.dueDate}
              onChange={(e) => setCharge({ ...charge, dueDate: e.target.value })}
            />
          </div>
          <label className="flex min-h-[40px] items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={charge.recurring}
              onChange={(e) => setCharge({ ...charge, recurring: e.target.checked })}
              className="rounded border-border"
            />
            Repeat this charge automatically
          </label>
          {charge.recurring && (
            <Select
              label="Interval"
              value={charge.recurringInterval}
              onChange={(e) => setCharge({ ...charge, recurringInterval: e.target.value })}
              options={[
                { value: "monthly", label: "Monthly" },
                { value: "semesterly", label: "Each semester" },
                { value: "annually", label: "Annually" },
              ]}
            />
          )}
          <Input
              label="Late fee ($), added once the charge is overdue"
              type="number"
              placeholder="0"
              value={charge.lateFee}
              onChange={(e) => setCharge({ ...charge, lateFee: e.target.value })}
            />
          <Select
            label="Category"
            value={charge.category}
            onChange={(e) => setCharge({ ...charge, category: e.target.value })}
            options={[
              { value: "dues", label: "Chapter dues" },
              { value: "national_dues", label: "National dues" },
              { value: "social_fees", label: "Social fees" },
              { value: "formal_fees", label: "Formal fees" },
              { value: "philanthropy", label: "Philanthropy tickets" },
              { value: "merchandise", label: "Merchandise" },
              { value: "team_dues", label: "Team dues" },
              { value: "travel", label: "Travel deposit" },
              { value: "tournament", label: "Tournament fees" },
              { value: "uniforms", label: "Uniform payment" },
              { value: "other", label: "Other" },
            ]}
          />
        </div>
      </Modal>



      <PaymentDetailModal
        open={Boolean(selectedPayment)}
        onClose={() => setSelectedPayment(null)}
        orgId={orgId}
        payment={selectedPayment}
        canManage={canManage}
        onRefresh={() => orgId && loadPayments(orgId)}
      />

      <ReminderComposerModal
        open={reminderOpen}
        onClose={() => setReminderOpen(false)}
        orgId={orgId}
        payments={payments}
        members={members}
        onSent={() => orgId && loadPayments(orgId)}
      />

      <Modal open={manualOpen} onClose={() => setManualOpen(false)} title="Log manual payment" description="Record cash, check, or Venmo payment" footer={<><Button variant="secondary" onClick={() => setManualOpen(false)}>Cancel</Button><Button onClick={logManualPayment}>Log payment</Button></>}>
        <div className="space-y-3">
          <Select label="Payment" value={manualForm.paymentId} onChange={(e) => setManualForm({ ...manualForm, paymentId: e.target.value })} options={payments.filter((p) => p.status !== "paid").map((p) => ({ value: p.id, label: `${p.member_profiles?.full_name ?? "Member"} — ${p.amount}` }))} placeholder="Select payment" />
          <Input label="Amount received ($)" type="number" value={manualForm.amount} onChange={(e) => setManualForm({ ...manualForm, amount: e.target.value })} />
          <Select label="Method" value={manualForm.method} onChange={(e) => setManualForm({ ...manualForm, method: e.target.value })} options={[{ value: "cash", label: "Cash" }, { value: "check", label: "Check" }, { value: "venmo", label: "Venmo/Zelle" }]} />
          <Input label="Notes" value={manualForm.notes} onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
