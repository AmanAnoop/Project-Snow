"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { mutate } from "@/lib/client/mutate";
import { PLATFORM_FEE_PERCENT } from "@/lib/payments/fee";
import {
  Alert, Button, Card, Input, Modal,
} from "@/components/ui";
import { DEFAULT_BUDGET_CATEGORIES } from "@/lib/finance-categories";

type SetupPath = "stripe" | "manual";

interface SetupWizardProps {
  orgId: string;
  open: boolean;
  onClose: () => void;
  onComplete: () => void;
  stripeConnected?: boolean;
  stripeChargesEnabled?: boolean;
}

export function FinanceSetupWizard({
  orgId,
  open,
  onClose,
  onComplete,
  stripeConnected,
  stripeChargesEnabled,
}: SetupWizardProps) {
  const [step, setStep] = useState(0);
  const [path, setPath] = useState<SetupPath | null>(null);
  // The same key every try, so members are charged once.
  const chargeKey = useRef(crypto.randomUUID());
  const [stripeDone, setStripeDone] = useState(Boolean(stripeConnected && stripeChargesEnabled));
  // Off until chosen: opening setup again must not bill everyone again.
  const [importRoster, setImportRoster] = useState(false);
  const [form, setForm] = useState({
    semesterLabel: "Current semester",
    semesterDuesAmount: "",
    semesterDuesDueDate: "",
    totalBudgetTarget: "",
    lateFeeAmount: "0",
    lateFeeDays: "14",
    balanceAlertThreshold: "",
  });
  const [saving, setSaving] = useState(false);
  const steps = useMemo(() => {
    if (!path) return ["Choose setup"];
    if (path === "manual") return ["Choose setup", "Budget structure"];
    return ["Choose setup", "Card payments", "Budget structure"];
  }, [path]);

  async function saveSetup(partial: Record<string, unknown>, complete = false) {
    setSaving(true);
    const res = await fetch("/api/finance/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        setupPath: path,
        semesterLabel: form.semesterLabel,
        semesterDuesAmount: form.semesterDuesAmount ? Number(form.semesterDuesAmount) : undefined,
        semesterDuesDueDate: form.semesterDuesDueDate || undefined,
        totalBudgetTarget: form.totalBudgetTarget ? Number(form.totalBudgetTarget) : undefined,
        lateFeeAmount: Number(form.lateFeeAmount) || 0,
        lateFeeDaysAfterDue: Number(form.lateFeeDays) || 14,
        balanceAlertThreshold: form.balanceAlertThreshold
          ? Number(form.balanceAlertThreshold)
          : undefined,
        complete,
        ...partial,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(err.error ?? "Setup save failed");
      return false;
    }
    return true;
  }

  async function startStripeOnboarding() {
    const res = await fetch("/api/stripe/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.error ?? "We couldn't open Stripe. Try again.");
      return;
    }
    if (data.url) {
      window.open(data.url, "_blank", "noopener,noreferrer");
      toast.success("Finish in the new tab, then press Check status.");
    }
  }

  async function refreshStripeStatus() {
    const res = await fetch(`/api/stripe/connect?org_id=${encodeURIComponent(orgId)}`);
    const data = await res.json().catch(() => ({}));
    if (data.chargesEnabled && data.detailsSubmitted) {
      setStripeDone(true);
      toast.success("Your Stripe account is ready.");
    } else {
      toast.error("Stripe is not finished yet.");
    }
  }

  function renderBody() {
    if (step === 0) {
      return (
        <div className="space-y-3">
          {([
            { id: "manual" as const, title: "Cash and checks", desc: "Charge dues here, and log cash and checks as they come in. You can add card payments later." },
            { id: "stripe" as const, title: "Cash, checks and card payments", desc: "Also connect your chapter's own Stripe account. Money goes straight to it." },
          ]).map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`w-full text-left rounded-lg border p-4 ${path === opt.id ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
              onClick={() => setPath(opt.id)}
            >
              <p className="font-medium">{opt.title}</p>
              <p className="text-sm text-muted-foreground mt-1">{opt.desc}</p>
            </button>
          ))}
        </div>
      );
    }

    const budgetStep = steps.length - 1;

    if (step === 1 && path === "stripe") {
      return (
        <div className="space-y-2">
          <Alert type="info" title="Your chapter's own Stripe account" description={`TouseOS never holds chapter money. It keeps ${PLATFORM_FEE_PERCENT}% of each card payment. You can finish this later and still charge dues now.`} />
          <div className="flex flex-wrap gap-2">
            <Button onClick={startStripeOnboarding}>Open Stripe</Button>
            <Button variant="secondary" onClick={refreshStripeStatus}>Check status</Button>
          </div>
          {stripeDone && <p className="text-sm text-green-600 dark:text-green-400">Your Stripe account is ready. Run the $1 test in Settings next.</p>}
        </div>
      );
    }

    if (step === budgetStep) {
      return (
        <div className="space-y-3">
          <Input label="Semester label" value={form.semesterLabel} onChange={(e) => setForm((f) => ({ ...f, semesterLabel: e.target.value }))} />
          <Input label="Dues per member ($)" type="number" value={form.semesterDuesAmount} onChange={(e) => setForm((f) => ({ ...f, semesterDuesAmount: e.target.value }))} />
          <Input label="Due date" type="date" value={form.semesterDuesDueDate} onChange={(e) => setForm((f) => ({ ...f, semesterDuesDueDate: e.target.value }))} />
          <Input label="Semester budget target ($)" type="number" value={form.totalBudgetTarget} onChange={(e) => setForm((f) => ({ ...f, totalBudgetTarget: e.target.value }))} />
          <p className="text-xs text-muted-foreground">
            Categories: {DEFAULT_BUDGET_CATEGORIES.map((c) => c.label).join(", ")}
          </p>
          <Input label="Late fee ($), added once dues are overdue" type="number" value={form.lateFeeAmount} onChange={(e) => setForm((f) => ({ ...f, lateFeeAmount: e.target.value }))} />
          <label className="flex min-h-[40px] items-center gap-2 text-sm">
            <input type="checkbox" checked={importRoster} onChange={(e) => setImportRoster(e.target.checked)} />
            Charge these dues to every active member when I finish
          </label>
          {path === "manual" && (
            <Link href="/finance?tab=budget" className="text-sm text-primary hover:underline">Open budget lines</Link>
          )}
        </div>
      );
    }

    return null;
  }

  function canContinue(): boolean {
    return step !== 0 || path != null;
  }

  async function onContinue() {
    if (step === 0 && path) {
      if (await saveSetup({ setupPath: path })) setStep(1);
      return;
    }

    const last = steps.length - 1;
    if (step < last) {
      setStep(step + 1);
      return;
    }

    const ok = await saveSetup({}, true);
    if (!ok) return;

    if (importRoster && Number(form.semesterDuesAmount) > 0) {
      setSaving(true);
      const r = await mutate<{ membersCharged: number }>("/api/finance/dues/launch-semester", {
        body: {
          orgId,
          amount: Number(form.semesterDuesAmount),
          dueDate: form.semesterDuesDueDate || undefined,
          title: form.semesterLabel || undefined,
          lateFee: Number(form.lateFeeAmount) || 0,
          requestKey: chargeKey.current,
        },
      }, { failure: "Your setup was saved, but members were not charged. Press Finish to try again." });
      setSaving(false);
      if (!r.ok) return;
      toast.success(`Charged ${r.data.membersCharged} ${r.data.membersCharged === 1 ? "member" : "members"}`);
    }

    toast.success("Finance setup complete");
    onComplete();
    onClose();
  }

  return (
    <Modal open={open} onClose={onClose} title="Chapter finance setup" size="lg">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Step {step + 1} of {steps.length}: {steps[step]}
        </p>
        <Card padding="sm">{renderBody()}</Card>
        <div className="flex justify-between">
          <Button variant="ghost" onClick={() => (step > 0 ? setStep(step - 1) : onClose())}>
            {step === 0 ? "Later" : "Back"}
          </Button>
          <Button loading={saving} disabled={!canContinue()} onClick={onContinue}>
            {step >= steps.length - 1 ? "Finish" : "Continue"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
