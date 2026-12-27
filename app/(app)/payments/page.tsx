"use client";

import Link from "next/link";

import { useState, useEffect, useCallback, useRef } from "react";
import { Plus, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { mutate } from "@/lib/client/mutate";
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
import { CardPaymentsNotice } from "@/components/payments/card-payments-notice";
import { PaymentCheckPanel } from "@/components/payments/payment-check-panel";
import { useCardPayments } from "@/components/payments/use-card-payments";
import { ReminderComposerModal } from "@/components/payments/reminder-composer-modal";
import { ChargeSheet } from "@/components/payments/charge-sheet";
import { RemindSheet } from "@/components/payments/remind-sheet";
import { parseAmount } from "@/components/reimbursements/reimbursement-sheet";
import { useQuickSheets } from "@/hooks/use-quick-sheets";
import { lateFeeDue } from "@/lib/payment-checkout";
import { computeLedger } from "@/lib/finance-ledger";
import type { FinanceSnapshot } from "@/lib/metrics/finance";
import { useOrg } from "@/hooks/use-org";
import { usePermissions } from "@/hooks/use-permissions";
import { useOpenFromLink } from "@/hooks/use-open-from-link";

export default function PaymentsPage() {
  const router = useRouter();
  const { orgId, userId, orgTimeZone } = useOrg();
  const { can, loading: accessLoading } = usePermissions();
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
  // Told that the same charge was just made. The next tap is a yes, but only to what was
  // reviewed: any change to the form takes the yes back.
  const [chargeAsked, setChargeAsked] = useState<{ id: string; about: string } | null>(null);
  const chargeAgain = chargeAsked?.about === JSON.stringify(charge) ? chargeAsked.id : null;
  const [manualOpen, setManualOpen] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState<PaymentWithMember | null>(null);
  const [manualForm, setManualForm] = useState({ paymentId: "", amount: "", method: "cash", notes: "" });
  const [reminderOpen, setReminderOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const { cards } = useCardPayments(orgId);
  const stripeCheckoutEnabled = Boolean(cards?.canPay);
  // One per open form, so sending it twice saves it once.
  const chargeKey = useRef(crypto.randomUUID());
  // The last try got no clear answer: keep its key, so sending it again can't charge twice.
  const chargeUnsure = useRef(false);
  // Behind short_menu: charge in three answers, remind in two taps (#293).
  const { access: quickSheets } = useQuickSheets(orgId);
  const quick = quickSheets !== null;
  const [chargeSheetOpen, setChargeSheetOpen] = useState(false);
  const [remindSheetOpen, setRemindSheetOpen] = useState(false);
  // Bumped after More options, so the sheet starts empty rather than keep what moved to the full form.
  const [chargeRound, setChargeRound] = useState(0);
  const manualKey = useRef(crypto.randomUUID());
  const confirmedReturn = useRef(false);
  const [finance, setFinance] = useState<(FinanceSnapshot & { scope?: "chapter" | "own" }) | null>(null);

  const loadPayments = useCallback(async (oid: string) => {
    setLoading(true);
    setLoadFailed(false);
    const [paymentsRes, memberRes, plansRes, financeRes] = await Promise.all([
      fetch(`/api/payments?org_id=${encodeURIComponent(oid)}`),
      fetch(`/api/members?org_id=${encodeURIComponent(oid)}&scope=roster`),
      fetch(`/api/payments/plans?org_id=${encodeURIComponent(oid)}`),
      fetch(`/api/finance/summary?org_id=${encodeURIComponent(oid)}`),
    ]);
    setFinance(financeRes.ok ? ((await financeRes.json()) as FinanceSnapshot & { scope: "chapter" | "own" }) : null);
    if (paymentsRes.ok) {
      setPayments((await paymentsRes.json()) as PaymentWithMember[]);
    }
    // Without the shared totals this page would show numbers no other page shows.
    if (!paymentsRes.ok || !financeRes.ok) setLoadFailed(true);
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

  // Back from the payment page. Being back proves nothing: ask what happened.
  useEffect(() => {
    if (!orgId || confirmedReturn.current) return;
    const params = new URLSearchParams(window.location.search);
    const ref = params.get("checkout");
    if (!ref && !params.get("cancelled")) return;
    confirmedReturn.current = true;
    window.history.replaceState(null, "", window.location.pathname);
    if (!ref) {
      toast("Payment cancelled. Nothing was charged.");
      return;
    }
    void mutate<{ status: string }>("/api/payments/confirm", { body: { checkoutRef: ref } }, { failure: "We couldn't check your payment yet. It will show here once it is confirmed." }).then((r) => {
      if (!r.ok) return;
      if (r.data.status === "paid") toast.success("Payment received. Your receipt is ready.");
      else if (r.data.status === "processing") toast.success("Your bank payment is processing. It can take a few days to clear.");
      else toast.error("The payment didn't go through. Nothing was recorded.");
      void loadPayments(orgId);
    });
  }, [orgId, loadPayments]);

  useEffect(() => {
    if (!userId) return;
    const me = members.find((m) => m.user_id === userId);
    setMyMemberId(me?.id ?? null);
  }, [userId, members]);

  // The database decides who sees the whole chapter; the screen only follows.
  const canViewAll = finance ? finance.scope === "chapter" : can("manage_payments");
  const canManage = can("manage_payments");
  function openFullCharge() {
    if (!chargeUnsure.current) chargeKey.current = crypto.randomUUID();
    setChargeAsked(null);
    setCreateOpen(true);
  }
  // The Create button links here with ?new=1 to start a charge. That button is
  // part of the same switch, so the link opens the short sheet.
  useOpenFromLink(accessLoading ? null : canManage, () => setChargeSheetOpen(true));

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
  const nextUnpaid = visiblePayments.find((p) => p.status === "overdue" && !p.processing) ?? visiblePayments.find((p) => ["pending", "partial", "failed"].includes(p.status) && !p.processing);

  async function payWithCard(p: PaymentWithMember) {
    const r = await mutate<{ url: string }>("/api/stripe/checkout", { body: { paymentId: p.id, email: p.member_profiles?.email } }, { failure: "The payment page didn't open. Nothing was charged." });
    if (r.ok) window.location.href = r.data.url;
  }

  async function createCharge() {
    if (!orgId || !charge.title || !charge.amount) return;
    setSaving(true);
    const r = await mutate<{ membersCharged: number }>("/api/payments", { body: { orgId, ...charge, requestKey: chargeKey.current, ...(chargeAgain ? { againAfter: chargeAgain } : {}) } }, { failure: "The charge wasn't created. Try again." });
    setSaving(false);
    if (!r.ok) {
      if (r.status === 0 || r.status >= 500) chargeUnsure.current = true;
      const made = (r.data as { justCharged?: unknown } | undefined)?.justCharged;
      if (typeof made === "string") setChargeAsked({ id: made, about: JSON.stringify(charge) });
      return;
    }
    chargeUnsure.current = false;
    toast.success(`Charged ${r.data.membersCharged} ${r.data.membersCharged === 1 ? "member" : "members"}`);
    setCreateOpen(false);
    setCharge({ title: "", amount: "", category: "dues", dueDate: "", lateFee: "", recurring: false, recurringInterval: "semesterly" });
    void loadPayments(orgId);
  }

  async function logManualPayment() {
    if (!orgId || !manualForm.paymentId || !manualForm.amount) return;
    setSaving(true);
    const r = await mutate("/api/payments/manual", { body: { orgId, ...manualForm, amount: parseFloat(manualForm.amount), requestKey: manualKey.current } }, { success: "Payment logged. The receipt is on the charge.", failure: "The payment wasn't logged. Try again." });
    setSaving(false);
    if (!r.ok) return;
    setManualOpen(false);
    setManualForm({ paymentId: "", amount: "", method: "cash", notes: "" });
    void loadPayments(orgId);
  }

  async function copyParentLink(p: PaymentWithMember) {
    if (!p.parent_pay_token) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/pay/${p.parent_pay_token}`);
      toast.success("Parent payment link copied");
    } catch {
      toast.error("Your browser didn't let us copy the link.");
    }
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
              <Button size="sm" icon={<Send size={14} />} onClick={() => (quick ? setRemindSheetOpen(true) : setReminderOpen(true))}>
                {quick ? "Remind" : `Remind ${owingCount} ${owingCount === 1 ? "member" : "members"}`}
              </Button>
            )}
            {canManage && (
              <Button variant={owingCount > 0 ? "secondary" : "primary"} size="sm" icon={<Plus size={14} />} onClick={() => (quick ? setChargeSheetOpen(true) : openFullCharge())}>
                New charge
              </Button>
            )}
            <ActionMenu
              label="More"
              variant="secondary"
              items={[
                ...(canManage ? [{ label: "Log cash or check", onClick: () => { manualKey.current = crypto.randomUUID(); setManualOpen(true); } }] : []),
                ...(canManage ? [{ label: "Treasurer handoff", onClick: () => router.push("/payments/handoff") }] : []),
                { label: "Payment plans", onClick: () => router.push("/payments/plan") },
                { label: "Request hardship help", onClick: () => router.push("/payments/hardship") },
                { label: "Reimbursements", onClick: () => router.push("/reimbursements") },
                ...(can("manage_budget") || can("view_payments")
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
                  <ProgressBar ariaLabel="Dues collected" value={totalCollected} max={totalExpected} className="mt-2 max-w-[200px]" />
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

          <CardPaymentsNotice cards={cards} canManage={canManage} />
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
              <PaymentList payments={[]} loading timeZone={orgTimeZone} />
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
          {orgId && canManage && <PaymentCheckPanel orgId={orgId} onChanged={() => loadPayments(orgId)} />}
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
                  <ProgressBar ariaLabel="Dues collected" value={totalCollected} max={totalExpected} className="mt-3 max-w-sm" />
                  <p className="m-0 mt-1.5 text-xs text-muted">
                    {formatCurrency(totalCollected)} of {formatCurrency(totalExpected)} paid
                  </p>
                </>
              )}
              {outstanding > 0 && nextUnpaid && stripeCheckoutEnabled && (
                <Button variant="accent" className="mt-4 w-full sm:w-auto" onClick={() => payWithCard(nextUnpaid)}>
                  Pay {formatCurrency(Math.max(0, Number(nextUnpaid.amount) - Number(nextUnpaid.paid_amount)) + lateFeeDue(nextUnpaid, orgTimeZone))}
                </Button>
              )}
            </section>
          )}

          <CardPaymentsNotice cards={cards} canManage={canManage} />

          <Section title="Charges">
            {loading ? (
              <PaymentList payments={[]} loading timeZone={orgTimeZone} />
            ) : visiblePayments.length === 0 ? (
              <EmptyState title="You have no charges" description="When your chapter bills you, it shows up here." />
            ) : (
              <PaymentList
                timeZone={orgTimeZone}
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
            <Button onClick={createCharge} loading={saving} disabled={!charge.title || !charge.amount}>{chargeAgain ? "Charge again" : "Create"}</Button>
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
        timeZone={orgTimeZone}
        cardsOn={cards ? cards.canPay : undefined}
        open={Boolean(selectedPayment)}
        onClose={() => setSelectedPayment(null)}
        orgId={orgId}
        payment={selectedPayment}
        canManage={canManage}
        onRefresh={() => orgId && loadPayments(orgId)}
      />

      {orgId && canManage && (
        <>
          <ChargeSheet
            key={`${orgId}-${chargeRound}`}
            open={chargeSheetOpen}
            onClose={() => setChargeSheetOpen(false)}
            orgId={orgId}
            timeZone={orgTimeZone}
            onCharged={(message) => { toast.success(message); void loadPayments(orgId); }}
            onMore={(values) => {
              setChargeSheetOpen(false);
              setChargeRound((n) => n + 1);
              setCharge((c) => ({ ...c, title: values.title, amount: parseAmount(values.amount) ?? "", dueDate: values.dueDate }));
              openFullCharge();
            }}
          />
          <RemindSheet
            key={orgId}
            open={remindSheetOpen}
            onClose={() => setRemindSheetOpen(false)}
            orgId={orgId}
            onSent={(message) => { toast.success(message); void loadPayments(orgId); }}
            onPartlySent={(message) => { setRemindSheetOpen(false); toast(message); void loadPayments(orgId); }}
            onUnsure={() => toast.error("We couldn't confirm the reminder went out. Ask a member if they got it before you send it again.")}
            onMore={() => { setRemindSheetOpen(false); setReminderOpen(true); }}
          />
        </>
      )}

      <ReminderComposerModal
        open={reminderOpen}
        onClose={() => setReminderOpen(false)}
        orgId={orgId}
        members={members}
        onSent={() => orgId && loadPayments(orgId)}
      />

      <Modal open={manualOpen} onClose={() => setManualOpen(false)} title="Log cash or check" description="Record a payment you took outside the app." footer={<><Button variant="secondary" onClick={() => setManualOpen(false)}>Cancel</Button><Button onClick={logManualPayment} loading={saving} disabled={!manualForm.paymentId || !manualForm.amount}>Log payment</Button></>}>
        <div className="space-y-3">
          <Select label="Payment" value={manualForm.paymentId} onChange={(e) => setManualForm({ ...manualForm, paymentId: e.target.value })} options={payments.filter((p) => ["pending", "partial", "overdue", "failed"].includes(p.status)).map((p) => ({ value: p.id, label: `${p.member_profiles?.full_name ?? "Member"}: ${formatCurrency(Math.max(0, Number(p.amount) - Number(p.paid_amount)))} left` }))} placeholder="Choose a charge" />
          <Input label="Amount received ($)" type="number" value={manualForm.amount} onChange={(e) => setManualForm({ ...manualForm, amount: e.target.value })} />
          <Select label="Method" value={manualForm.method} onChange={(e) => setManualForm({ ...manualForm, method: e.target.value })} options={[{ value: "cash", label: "Cash" }, { value: "check", label: "Check" }, { value: "venmo", label: "Venmo/Zelle" }]} />
          <Input label="Notes" value={manualForm.notes} onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
