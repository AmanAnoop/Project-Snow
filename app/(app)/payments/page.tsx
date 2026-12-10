"use client";

import Link from "next/link";

import { useState, useEffect, useCallback } from "react";
import { Plus, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { toastResponseError } from "@/lib/client/mutate";
import {
  ActionMenu, Badge, Button, EmptyState, ErrorState,
  Input, Modal, PageHeader, ProgressBar, Section, Select,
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
import { computeLedger } from "@/lib/finance-ledger";
import type { FinanceSnapshot } from "@/lib/metrics/finance";
import { useOrg } from "@/hooks/use-org";

export default function PaymentsPage() {
  const router = useRouter();
  const { orgId, userId, role: myRole, orgTimeZone } = useOrg();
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
  const [loadFailed, setLoadFailed] = useState(false);
  const [myMemberId, setMyMemberId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [charge, setCharge] = useState({ title: "", amount: "", category: "dues", dueDate: "", lateFee: "", recurring: false, recurringInterval: "semesterly" });
  const [manualOpen, setManualOpen] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState<PaymentWithMember | null>(null);
  const [manualForm, setManualForm] = useState({ paymentId: "", amount: "", method: "cash", notes: "" });
  const [reminderOpen, setReminderOpen] = useState(false);
  const [stripeCheckoutEnabled, setStripeCheckoutEnabled] = useState(false);
  const [finance, setFinance] = useState<FinanceSnapshot | null>(null);

  const loadPayments = useCallback(async (oid: string) => {
    setLoading(true);
    setLoadFailed(false);
    const [paymentsRes, memberRes, plansRes, financeRes] = await Promise.all([
      fetch(`/api/payments?org_id=${encodeURIComponent(oid)}`),
      fetch(`/api/members?org_id=${encodeURIComponent(oid)}&scope=roster`),
      fetch(`/api/payments/plans?org_id=${encodeURIComponent(oid)}`),
      fetch(`/api/finance/summary?org_id=${encodeURIComponent(oid)}`),
    ]);
    setFinance(financeRes.ok ? ((await financeRes.json()) as FinanceSnapshot) : null);
    if (paymentsRes.ok) {
      setPayments((await paymentsRes.json()) as PaymentWithMember[]);
    } else {
      setLoadFailed(true);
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

  // The shared ledger (org_finance_summary): same numbers as Home, Admin and
  // Health. For a member it covers only their own charges (RLS). Until it
  // loads, the same rules computed from the charges on screen.
  const localLedger = computeLedger(visiblePayments, { timeZone: orgTimeZone });
  const summary = finance?.summary ?? localLedger.summary;
  const totalExpected = summary.charged;
  const totalCollected = summary.collected;
  const outstanding = summary.outstanding;
  const owingCount = summary.membersOwing;
  const overdueIds = new Set(localLedger.charges.filter((c) => c.overdue).map((c) => c.id));
  const overdue = visiblePayments.filter((p) => overdueIds.has(p.id));
  const nextUnpaid = visiblePayments.find((p) => p.status === "overdue") ?? visiblePayments.find((p) => p.status === "pending" || p.status === "partial");

  async function payWithCard(p: PaymentWithMember) {
    const res = await fetch("/api/stripe/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentId: p.id, email: p.member_profiles?.email }),
    });
    const data = await res.json().catch(() => ({}));
    if (data.url) window.open(data.url, "_blank");
    else toast.error(data.error ?? "Could not start checkout");
  }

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
    } else void toastResponseError(res, "Failed to create charge");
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
        title="Dues"
        description={canViewAll ? "Who owes what, and what has come in." : "Your charges and payment history."}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {canManage && owingCount > 0 && (
              <Button size="sm" icon={<Send size={14} />} onClick={() => setReminderOpen(true)}>
                Remind {owingCount} {owingCount === 1 ? "member" : "members"}
              </Button>
            )}
            {canManage && (
              <Button variant={owingCount > 0 ? "secondary" : "primary"} size="sm" icon={<Plus size={14} />} onClick={() => setCreateOpen(true)}>
                New charge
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

      {loadFailed ? (
        <ErrorState title="Could not load dues" description="Check your connection and try again." onRetry={() => orgId && loadPayments(orgId)} />
      ) : canViewAll ? (
        <>
          <dl className="m-0 grid grid-cols-2 gap-y-5 border-b border-border pb-5 sm:grid-cols-3 sm:divide-x sm:divide-border">
            <div className="min-w-0 pr-5">
              <dt className="text-xs font-medium text-muted">Outstanding</dt>
              <dd className="m-0 mt-1 text-[26px] font-semibold leading-8 tracking-tight tabular-nums text-foreground">{loading ? "—" : formatCurrency(outstanding)}</dd>
              <dd className="m-0 mt-1 text-xs text-muted">
                {loading ? "\u00a0" : owingCount === 0 ? "Everyone is paid up" : `${owingCount} ${owingCount === 1 ? "member owes" : "members owe"}`}
              </dd>
            </div>
            <div className="min-w-0 sm:px-5">
              <dt className="text-xs font-medium text-muted">Collected</dt>
              <dd className="m-0 mt-1 text-[26px] font-semibold leading-8 tracking-tight tabular-nums text-foreground">{loading ? "—" : formatCurrency(totalCollected)}</dd>
              {totalExpected > 0 && (
                <dd className="m-0">
                  <ProgressBar value={totalCollected} max={totalExpected} className="mt-2 max-w-[200px]" />
                  <span className="mt-1.5 block text-xs text-muted">
                    {summary.collectionRate ?? 0}% of {formatCurrency(totalExpected)}
                  </span>
                </dd>
              )}
            </div>
            <div className="min-w-0 pr-5 sm:pl-5">
              <dt className="text-xs font-medium text-muted">Members overdue</dt>
              <dd className="m-0 mt-1 text-[26px] font-semibold leading-8 tracking-tight tabular-nums text-foreground">{loading ? "—" : summary.membersOverdue}</dd>
              <dd className="m-0 mt-1 text-xs text-muted">
                {formatCurrency(summary.overdueAmount)} across {summary.overdueCharges} {summary.overdueCharges === 1 ? "charge" : "charges"}
                {summary.unappliedCredit > 0 && ` · ${formatCurrency(summary.unappliedCredit)} unused credit`}
              </dd>
            </div>
          </dl>

          {orgId && <StripeDestinationBanner orgId={orgId} canManage={canManage} />}
          {canManage && <HardshipReviewPanel orgId={orgId} />}

          <Section
            title="Members"
            action={
              planCount > 0 ? (
                <Link href="/payments/plan" className="text-xs font-medium text-muted no-underline hover:text-foreground">
                  {planCount} active payment {planCount === 1 ? "plan" : "plans"}
                </Link>
              ) : undefined
            }
          >
            {loading ? (
              <PaymentList payments={[]} loading />
            ) : (
              <MemberDuesTable
                rows={buildMemberDuesRows(members, visiblePayments, paymentPlans, orgTimeZone)}
                onSelectMember={(memberId) => {
                  const payment = visiblePayments.find((p) => p.member_id === memberId);
                  if (payment) setSelectedPayment(payment);
                }}
              />
            )}
          </Section>
          {orgId && canManage && <StripeReconciliationPanel orgId={orgId} />}
        </>
      ) : (
        <>
          {!loading && visiblePayments.length > 0 && (
            <section aria-label="Your balance" className="border-b border-border pb-5">
              <p className="m-0 text-xs font-medium text-muted">Balance</p>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <p className="m-0 text-[34px] font-semibold leading-10 tracking-tight tabular-nums text-foreground">{formatCurrency(outstanding)}</p>
                <Badge
                  label={outstanding <= 0 ? "Paid" : overdue.length > 0 ? "Overdue" : "Due"}
                  color={outstanding <= 0 ? "green" : overdue.length > 0 ? "red" : "yellow"}
                />
              </div>
              {totalExpected > 0 && (
                <>
                  <ProgressBar value={totalCollected} max={totalExpected} className="mt-3 max-w-sm" />
                  <p className="m-0 mt-1.5 text-xs text-muted">
                    {formatCurrency(totalCollected)} of {formatCurrency(totalExpected)} paid
                  </p>
                </>
              )}
              {outstanding > 0 && nextUnpaid && stripeCheckoutEnabled && (
                <Button variant="accent" className="mt-4 w-full sm:w-auto" onClick={() => payWithCard(nextUnpaid)}>
                  Pay {formatCurrency(Math.max(0, Number(nextUnpaid.amount) - Number(nextUnpaid.paid_amount)))}
                </Button>
              )}
            </section>
          )}

          {orgId && <StripeDestinationBanner orgId={orgId} canManage={canManage} />}

          <Section title="Charges">
            {loading ? (
              <PaymentList payments={[]} loading />
            ) : visiblePayments.length === 0 ? (
              <EmptyState title="You have no charges" description="When your chapter bills you, it shows up here." />
            ) : (
              <PaymentList
                ownView
                payments={visiblePayments}
                stripeCheckoutEnabled={stripeCheckoutEnabled}
                onSelect={(p) => setSelectedPayment(p)}
                onCopyParentLink={copyParentLink}
                onPayStripe={payWithCard}
              />
            )}
          </Section>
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

      <Modal open={manualOpen} onClose={() => setManualOpen(false)} title="Log cash or check" description="Record a payment you took outside the app." footer={<><Button variant="secondary" onClick={() => setManualOpen(false)}>Cancel</Button><Button onClick={logManualPayment}>Log payment</Button></>}>
        <div className="space-y-3">
          <Select label="Payment" value={manualForm.paymentId} onChange={(e) => setManualForm({ ...manualForm, paymentId: e.target.value })} options={payments.filter((p) => p.status !== "paid").map((p) => ({ value: p.id, label: `${p.member_profiles?.full_name ?? "Member"}: ${formatCurrency(Math.max(0, Number(p.amount) - Number(p.paid_amount)))} left` }))} placeholder="Choose a charge" />
          <Input label="Amount received ($)" type="number" value={manualForm.amount} onChange={(e) => setManualForm({ ...manualForm, amount: e.target.value })} />
          <Select label="Method" value={manualForm.method} onChange={(e) => setManualForm({ ...manualForm, method: e.target.value })} options={[{ value: "cash", label: "Cash" }, { value: "check", label: "Check" }, { value: "venmo", label: "Venmo/Zelle" }]} />
          <Input label="Notes" value={manualForm.notes} onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
