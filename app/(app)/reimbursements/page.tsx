"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import {
  CheckCircle, Clock, DollarSign, Download, Plus,
  Receipt, Upload, X, XCircle,
} from "lucide-react";
import toast from "react-hot-toast";
import { createClient } from "@/lib/supabase/client";
import {
  Badge, Button, Card, EmptyState, ErrorState,
  Input, Modal, PageHeader, Select, StatCard, Tabs, Textarea, useConfirm, OutOfDate,
} from "@/components/ui";
import { downloadCsv, formatCurrency, formatDate } from "@/lib/utils";
import type { Reimbursement } from "@/types";
import { ApprovalChips, ReimbursementList } from "@/components/reimbursements/reimbursement-list";
import { HardshipReviewPanel } from "@/components/payments/hardship-review-panel";
import { usePermissions } from "@/hooks/use-permissions";
import { useOpenFromLink } from "@/hooks/use-open-from-link";
import {
  DEFAULT_EXEC_THRESHOLD,
  hasReceipt,
  markPaid,
  nextStepLabel,
  stepsAvailableTo,
  STEP_LABEL,
  thresholdFromSettings,
  thresholdOf,
  type ApprovalStep,
} from "@/lib/reimbursement-routing";
import { mutate } from "@/lib/client/mutate";
import { uploadPrivateFile } from "@/lib/supabase/private-files";
import { useQuickSheets } from "@/hooks/use-quick-sheets";
import { formatRate, fullFormFromSheet, ReimbursementSheet, type UploadResult } from "@/components/reimbursements/reimbursement-sheet";
import { ReimbursementThread } from "@/components/reimbursements/reimbursement-thread";
import { ReimbursementTracker } from "@/components/reimbursements/reimbursement-tracker";

const STATUS_COLOR: Record<string, string> = {
  submitted: "yellow", needs_info: "orange", approved: "blue",
  rejected: "red", paid: "green",
};

const CATEGORIES = [
  "Food & catering", "Venue / facility", "Transportation",
  "Security", "Decorations", "Printing & materials",
  "Equipment", "Hotel / lodging", "Entertainment",
  "Philanthropy", "Recruitment", "Technology", "Other",
];

type LineOption = { id: string; category: string; budget_label: string | null; is_event_budget: boolean };

function lineLabel(l: LineOption): string {
  return `${l.category} — ${l.is_event_budget ? "event budget" : l.budget_label ?? "chapter budget"}`;
}

export default function ReimbursementsPage() {
  const confirm = useConfirm();
  const supabase = createClient();
  const { orgId, userId, role: myRole, can, loading: accessLoading } = usePermissions();
  const fileRef = useRef<HTMLInputElement>(null);
  const attachRef = useRef<HTMLInputElement>(null);
  const [reimbs, setReimbs] = useState<Reimbursement[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState("pending");
  const [submitOpen, setSubmitOpen] = useState(false);
  // Behind short_menu: three steps to ask for money back, tracked like a package (#294).
  const { access: quickSheets } = useQuickSheets(orgId);
  const quick = quickSheets !== null;
  const [quickOpen, setQuickOpen] = useState(false);
  // Bumped after More options, so the sheet starts empty next time rather than keep what moved to the full form.
  const [quickRound, setQuickRound] = useState(0);
  const openSubmit = () => (quick ? setQuickOpen(true) : setSubmitOpen(true));
  // The Create button links here with ?new=1 to request one. Every member can.
  useOpenFromLink(accessLoading ? null : true, openSubmit);
  const [selected, setSelected] = useState<Reimbursement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [rejectNotes, setRejectNotes] = useState("");
  const [openingReceipt, setOpeningReceipt] = useState(false);
  const [threshold, setThreshold] = useState<number>(DEFAULT_EXEC_THRESHOLD);
  const [thresholdDraft, setThresholdDraft] = useState(String(DEFAULT_EXEC_THRESHOLD));
  // Gas by miles (#300): the chapter's rate, kept in its settings.
  const [mileageRate, setMileageRate] = useState<number | null>(null);
  const [rateDraft, setRateDraft] = useState("");
  const [savingRate, setSavingRate] = useState(false);
  const [savingThreshold, setSavingThreshold] = useState(false);
  const [selectedLines, setSelectedLines] = useState<LineOption[]>([]);

  async function openReceipt(reimbursementId: string) {
    if (!orgId) return;
    setOpeningReceipt(true);
    const res = await fetch(
      `/api/reimbursements/signed-url?org_id=${encodeURIComponent(orgId)}&reimbursement_id=${encodeURIComponent(reimbursementId)}`,
    );
    setOpeningReceipt(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) {
      toast.error((data as { error?: string }).error ?? "Could not open receipt");
      return;
    }
    window.open(data.url as string, "_blank", "noopener,noreferrer");
  }

  const [form, setForm] = useState({
    amount: "", category: "Food & catering", description: "",
    eventId: "", receiptUrl: "", budgetLineId: "",
  });
  const [formLines, setFormLines] = useState<LineOption[]>([]);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  // One key per request, the same on every try, so sending it again never makes a second one.
  const formKey = useRef<string | null>(null);
  // The receipt already uploaded for this form, so another try sends the same one.
  const formReceipt = useRef<{ file: File; path: string } | null>(null);
  const [events, setEvents] = useState<Array<{ id: string; title: string }>>([]);
  const [budgetSummary, setBudgetSummary] = useState<{ remaining: number; budgeted: number; spent: number } | null>(null);

  const canReview = can("manage_payments") || can("manage_budget");
  const canSetThreshold = ["owner", "president"].includes(myRole);

  const load = useCallback(async (oid: string) => {
    setLoading(true);
    setFailed(false);
    try {
      const res = await fetch(`/api/reimbursements?org_id=${encodeURIComponent(oid)}`);
      if (!res.ok) throw new Error(String(res.status));
      const data = ((await res.json()) ?? []) as Reimbursement[];
      setReimbs(data);
      setSelected((prev) => (prev ? data.find((r) => r.id === prev.id) ?? null : prev));
    } catch {
      setFailed(true);
      toast.error("The requests didn't load. Try again.");
    }
    setLoading(false);
  }, []);

  const loadLines = useCallback(async (eventId: string | null): Promise<LineOption[]> => {
    if (!orgId) return [];
    const qs = new URLSearchParams({ org_id: orgId });
    if (eventId) qs.set("event_id", eventId);
    const res = await fetch(`/api/reimbursements/budget-lines?${qs}`);
    if (!res.ok) return [];
    const data = (await res.json().catch(() => ({}))) as { lines?: LineOption[] };
    return data.lines ?? [];
  }, [orgId]);

  useEffect(() => {
    if (!orgId) return;
    supabase
      .from("events")
      .select("id, title")
      .eq("org_id", orgId)
      .order("starts_at", { ascending: false })
      .limit(30)
      .then(({ data: eRes }) => setEvents((eRes ?? []) as Array<{ id: string; title: string }>));
    load(orgId);
    supabase
      .from("organizations")
      .select("settings")
      .eq("id", orgId)
      .maybeSingle()
      .then(({ data }) => {
        const t = thresholdFromSettings(data?.settings);
        setThreshold(t);
        setThresholdDraft(String(t));
        const raw = (data?.settings as Record<string, unknown> | null)?.reimbursement_mileage_rate;
        const r = typeof raw === "number" && raw > 0 && raw <= 5 ? raw : null;
        setMileageRate(r);
        setRateDraft(r ? String(r) : "");
      });
    fetch(`/api/budget?org_id=${encodeURIComponent(orgId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        const budgets = Array.isArray(data) ? data : [data];
        // The chapter budget, not an event's own budget.
        const chapter = budgets.filter((b: { event_id?: string | null }) => !b.event_id);
        const active = chapter.find((b: { archived_at?: string | null }) => !b.archived_at) ?? chapter[0];
        if (!active) return;
        const lines = (active.budget_lines ?? []) as Array<{ type: string; budgeted: number; actual: number }>;
        const expenseLines = lines.filter((l) => l.type === "expense");
        const budgeted = expenseLines.reduce((s, l) => s + Number(l.budgeted ?? 0), 0);
        const spent = expenseLines.reduce((s, l) => s + Number(l.actual ?? 0), 0);
        setBudgetSummary({ budgeted, spent, remaining: Math.max(0, budgeted - spent) });
      });
  }, [supabase, orgId, load]);

  // Budget lines for the open request (officers can change the line until it's paid).
  const selectedId = selected?.id ?? null;
  const selectedEventId = selected?.event_id ?? null;
  useEffect(() => {
    if (!selectedId || !canReview) { setSelectedLines([]); return; }
    let cancelled = false;
    loadLines(selectedEventId).then((lines) => { if (!cancelled) setSelectedLines(lines); });
    return () => { cancelled = true; };
  }, [selectedId, selectedEventId, canReview, loadLines]);

  useEffect(() => {
    if (!submitOpen) return;
    loadLines(form.eventId || null).then(setFormLines);
  }, [submitOpen, form.eventId, loadLines]);

  async function uploadReceipt(file: File): Promise<string | null> {
    if (!orgId) return null;
    const ending = file.name.match(/\.[a-z0-9]{1,8}$/i)?.[0].toLowerCase() ?? "";
    const saved = await uploadPrivateFile(supabase, {
      bucket: "receipts", path: `${orgId}/receipts/${crypto.randomUUID()}${ending}`, file, owner: { orgId },
    });
    if (!saved.ok) { toast.error(saved.error); return null; }
    return saved.path;
  }

  async function uploadForSheet(file: File): Promise<UploadResult> {
    if (!orgId) return { ok: false, error: "Pick your chapter first." };
    const ending = file.name.match(/\.[a-z0-9]{1,8}$/i)?.[0].toLowerCase() ?? "";
    const saved = await uploadPrivateFile(supabase, {
      bucket: "receipts", path: `${orgId}/receipts/${crypto.randomUUID()}${ending}`, file, owner: { orgId },
    });
    return saved.ok ? { ok: true, path: saved.path } : { ok: false, error: saved.error };
  }

  async function submitReimbursement() {
    if (!orgId || !form.amount || !form.description) return;
    setUploading(true);

    let receiptUrl = form.receiptUrl;
    if (receiptFile) {
      if (formReceipt.current?.file !== receiptFile) {
        const uploaded = await uploadReceipt(receiptFile);
        if (!uploaded) { setUploading(false); return; }
        formReceipt.current = { file: receiptFile, path: uploaded };
      }
      receiptUrl = formReceipt.current.path;
    }

    const r = await mutate("/api/reimbursements", {
      body: {
        orgId,
        client_key: (formKey.current ??= crypto.randomUUID()),
        amount: form.amount,
        category: form.category,
        description: form.description,
        eventId: form.eventId || null,
        budgetLineId: form.budgetLineId || null,
        receiptUrl: receiptUrl || null,
      },
    }, { success: "Reimbursement submitted", failure: "Failed to submit" });
    setUploading(false);
    // 409: an earlier try was saved, then this one was changed. Show the one that was saved.
    if (!r.ok && r.status !== 409) return;
    formKey.current = null;
    formReceipt.current = null;
    setTab("pending");
    setSubmitOpen(false);
    setForm({ amount: "", category: "Food & catering", description: "", eventId: "", receiptUrl: "", budgetLineId: "" });
    setReceiptFile(null);
    load(orgId);
  }

  async function deleteReimbursement(id: string) {
    if (!orgId || !(await confirm({ title: "Delete this request?", description: "This can't be undone.", confirmLabel: "Delete request", danger: true }))) return;
    setActionLoading(true);
    const r = await mutate(
      `/api/reimbursements?id=${encodeURIComponent(id)}&org_id=${encodeURIComponent(orgId)}`,
      { method: "DELETE" },
      { success: "Reimbursement deleted", failure: "Delete failed" },
    );
    setActionLoading(false);
    if (!r.ok) return;
    setSelected(null);
    load(orgId);
  }

  async function act(
    id: string,
    body: { action: string; step?: ApprovalStep; reason?: string; budgetLineId?: string | null; receiptUrl?: string },
    keepOpen = false,
  ) {
    if (!orgId) return;
    setActionLoading(true);
    const r = await mutate<Reimbursement & { message?: string }>(
      "/api/reimbursements",
      { method: "PATCH", body: { id, ...body } },
      { silent: false, failure: "Update failed" },
    );
    setActionLoading(false);
    if (!r.ok) return;
    toast.success(r.data.message ?? "Request updated");
    if (!keepOpen) {
      setSelected(null);
      setRejectNotes("");
    }
    load(orgId);
  }

  function handleReject() {
    if (!selected) return;
    const reason = rejectNotes.trim();
    if (!reason) {
      toast.error("Add a short reason for the member");
      return;
    }
    act(selected.id, { action: "reject", reason });
  }

  async function attachReceipt(file: File) {
    if (!selected) return;
    setActionLoading(true);
    const url = await uploadReceipt(file);
    setActionLoading(false);
    if (!url) return;
    act(selected.id, { action: "attach_receipt", receiptUrl: url }, true);
  }

  async function saveMileageRate() {
    if (!orgId) return;
    const text = rateDraft.trim();
    const n = text === "" ? null : Number(text);
    if (n !== null && (!/^\d+(\.\d{1,3})?$/.test(text) || n <= 0 || n > 5)) {
      toast.error("Enter a rate like 0.67, or leave it empty to turn gas by miles off");
      return;
    }
    setSavingRate(true);
    const r = await mutate("/api/org/settings", {
      method: "PATCH",
      body: { orgId, settingsPatch: { reimbursement_mileage_rate: n } },
    }, { success: n === null ? "Members can't ask for gas by the mile now" : "Gas rate saved", failure: "Couldn't save the gas rate" });
    setSavingRate(false);
    if (r.ok) setMileageRate(n);
  }

  async function saveThreshold() {
    if (!orgId) return;
    const n = Number(thresholdDraft);
    if (!Number.isFinite(n) || n < 0) {
      toast.error("Enter an amount of $0 or more");
      return;
    }
    setSavingThreshold(true);
    const r = await mutate("/api/org/settings", {
      method: "PATCH",
      body: { orgId, settingsPatch: { reimbursement_exec_threshold: n } },
    }, { success: "Approval threshold saved", failure: "Couldn't save the threshold" });
    setSavingThreshold(false);
    if (r.ok) setThreshold(n);
  }

  const filtered = reimbs.filter((r) => {
    if (tab === "pending") return ["submitted", "needs_info"].includes(r.status);
    if (tab === "approved") return r.status === "approved";
    if (tab === "paid") return r.status === "paid";
    if (tab === "rejected") return r.status === "rejected";
    return true;
  });

  const pendingCount = reimbs.filter((r) => ["submitted", "needs_info"].includes(r.status)).length;
  const totalPending = reimbs
    .filter((r) => ["submitted", "needs_info", "approved"].includes(r.status))
    .reduce((s, r) => s + Number(r.amount), 0);
  const totalPaid = reimbs.filter((r) => r.status === "paid").reduce((s, r) => s + Number(r.amount), 0);

  const actor = { userId: userId ?? "", role: myRole };
  const selectedSteps = selected && canReview && userId ? stepsAvailableTo(selected, actor) : [];
  const selectedPayable = selected && canReview && userId ? markPaid(selected, actor).ok : false;
  const isMine = Boolean(selected && userId && selected.submitted_by === userId);
  const selectedNext = selected ? nextStepLabel(selected) : null;

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Reimbursements"
        description={`${pendingCount} pending · ${formatCurrency(totalPending)} in pipeline`}
        action={
          <div className="flex gap-2 flex-wrap">
            <Link href="/finance"><Button variant="secondary" size="sm">Budget & Finance</Button></Link>
            <Link href="/payments"><Button variant="secondary" size="sm">Payments</Button></Link>
            {canReview && (
              <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={() => downloadCsv("reimbursements.csv", reimbs.map((r) => ({ Submitter: r.submitted_by_name ?? "", Amount: r.amount, Category: r.category, Description: r.description, Status: r.status, "Treasurer approval": r.treasurer_approved_by_name ?? (r.treasurer_approved_at ? "yes" : ""), "President approval": r.president_approved_by_name ?? (r.president_approved_at ? "yes" : ""), "Budget line": r.budget_line?.category ?? "", Date: formatDate(r.created_at) })))}>Export</Button>
            )}
            <Button size="sm" icon={<Plus size={14} />} onClick={openSubmit}>Request reimbursement</Button>
          </div>
        }
      />
      <OutOfDate show={failed && reimbs.length > 0} onRetry={() => { void (orgId && load(orgId)); }} />

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard title="Pending" value={pendingCount} deltaType={pendingCount > 0 ? "down" : "neutral"} icon={<Clock size={18} />} />
        <StatCard title="In pipeline" value={formatCurrency(totalPending)} icon={<DollarSign size={18} />} />
        <StatCard title="Total paid" value={formatCurrency(totalPaid)} deltaType="up" icon={<CheckCircle size={18} />} />
        <StatCard title="Total requests" value={reimbs.length} icon={<Receipt size={18} />} />
        {budgetSummary && (
          <StatCard
            title="Budget remaining"
            value={budgetSummary.budgeted > 0 ? formatCurrency(budgetSummary.remaining) : "—"}
            delta={budgetSummary.budgeted > 0 ? `${formatCurrency(budgetSummary.spent)} spent of ${formatCurrency(budgetSummary.budgeted)}` : "No budget set"}
            icon={<DollarSign size={18} />}
          />
        )}
      </div>

      {canReview && (
        <Card padding="sm">
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <p className="text-sm text-muted-foreground flex-1">
              Up to {formatCurrency(threshold)}, treasurer approval is enough. Above that, the president (or owner)
              must also approve before it can be paid. Every approval needs a receipt, and nobody can approve their own request.
            </p>
            {canSetThreshold && (
              <>
                <Input
                  label="President approval above ($)"
                  type="number"
                  min={0}
                  className="w-full sm:w-40"
                  value={thresholdDraft}
                  onChange={(e) => setThresholdDraft(e.target.value)}
                />
                <Button variant="secondary" className="h-11" loading={savingThreshold} onClick={saveThreshold}>Save</Button>
              </>
            )}
          </div>
          {quick && canSetThreshold && (
            <div className="mt-3 flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-end">
              <p className="flex-1 text-sm text-muted-foreground">
                {mileageRate ? `Gas is paid at ${formatRate(mileageRate)} a mile.` : "Set a rate per mile and members can ask to be paid for miles driven."}
              </p>
              <Input
                label="Gas rate per mile ($)"
                inputMode="decimal"
                className="w-full sm:w-40"
                placeholder="0.67"
                value={rateDraft}
                onChange={(e) => setRateDraft(e.target.value)}
              />
              <Button variant="secondary" className="h-11" loading={savingRate} onClick={saveMileageRate}>Save rate</Button>
            </div>
          )}
        </Card>
      )}

      <Tabs
        tabs={[
          { id: "pending", label: "Pending", count: pendingCount },
          { id: "approved", label: "Approved" },
          { id: "paid", label: "Paid" },
          { id: "rejected", label: "Rejected" },
          { id: "hardship", label: "Hardship" },
          { id: "all", label: "All", count: reimbs.length },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "hardship" && orgId && canReview ? (
        <HardshipReviewPanel orgId={orgId} />
      ) : loading ? (
        <div className="space-y-2">{[1, 2, 3].map((i) => <Card key={i} className="h-16 animate-pulse bg-surface-2 border-0">&nbsp;</Card>)}</div>
      ) : failed && reimbs.length === 0 ? (
        <ErrorState title="The requests didn't load" onRetry={() => { void (orgId && load(orgId)); }} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Receipt size={24} />}
          title={tab === "pending" ? "No pending requests" : "No reimbursements found"}
          description="Submit a reimbursement request after spending chapter funds."
          action={tab === "pending" ? <Button size="sm" icon={<Plus size={14} />} onClick={openSubmit}>Submit request</Button> : undefined}
        />
      ) : (
        <ReimbursementList
          items={filtered}
          onSelect={setSelected}
          showApprovalHints={tab === "pending" || tab === "approved" || tab === "all"}
          showTracker={quick}
        />
      )}

      <Modal
        open={submitOpen}
        onClose={() => setSubmitOpen(false)}
        title="Submit reimbursement request"
        description="Upload your receipt and describe what was purchased."
        footer={
          <>
            <Button variant="secondary" onClick={() => setSubmitOpen(false)}>Cancel</Button>
            <Button onClick={submitReimbursement} loading={uploading} disabled={!form.amount || !form.description}>Submit</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <Input label="Amount ($)" type="number" required placeholder="45.00" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            <Select label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
          </div>
          <Textarea label="Description *" placeholder="What was purchased and why?" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          {events.length > 0 && (
            <Select
              label="Assign to event (optional)"
              value={form.eventId}
              onChange={(e) => setForm({ ...form, eventId: e.target.value, budgetLineId: "" })}
              placeholder="No specific event"
              options={events.map((e) => ({ value: e.id, label: e.title }))}
            />
          )}
          {formLines.length > 0 && (
            <Select
              label="Budget line (optional)"
              value={form.budgetLineId}
              onChange={(e) => setForm({ ...form, budgetLineId: e.target.value })}
              placeholder="Not sure"
              options={formLines.map((l) => ({ value: l.id, label: lineLabel(l) }))}
            />
          )}
          {Number(form.amount) > threshold && (
            <p className="text-xs text-muted-foreground">
              Over {formatCurrency(threshold)}: this needs treasurer and president approval.
            </p>
          )}

          <div>
            <label className="text-sm font-medium block mb-1.5" htmlFor="reimb-receipt">Receipt</label>
            <div
              onClick={() => fileRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-4 text-center cursor-pointer transition-colors ${receiptFile ? "border-primary/50 bg-primary/5" : "border-border hover:border-primary/40"}`}
            >
              {receiptFile ? (
                <div className="flex items-center justify-center gap-2">
                  <Receipt size={16} className="text-primary" />
                  <p className="text-sm font-medium text-foreground">{receiptFile.name}</p>
                  <button aria-label="Remove receipt" type="button" onClick={(e) => { e.stopPropagation(); setReceiptFile(null); }} className="text-muted-foreground hover:text-red-500">
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <div>
                  <Upload size={18} className="mx-auto text-muted-foreground mb-1" />
                  <p className="text-sm text-muted-foreground">Upload receipt (photo or PDF)</p>
                  <p className="text-xs text-muted-foreground mt-1">A receipt is required before anyone can approve it.</p>
                </div>
              )}
              <input id="reimb-receipt" ref={fileRef} type="file" className="hidden" accept="image/*,application/pdf" onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)} />
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={!!selected}
        onClose={() => { setSelected(null); setRejectNotes(""); }}
        title={selected?.description ?? ""}
        size="md"
        footer={
          <div className="flex gap-2 flex-wrap w-full">
            {selected && selected.status === "submitted" && selectedSteps.map((step) => (
              <Button
                key={step}
                loading={actionLoading}
                onClick={() => act(selected.id, { action: "approve", step })}
                icon={<CheckCircle size={14} />}
              >
                {STEP_LABEL[step]} approve
              </Button>
            ))}
            {canReview && !isMine && selected && selected.status === "submitted" && (
              <>
                <Button variant="secondary" loading={actionLoading} onClick={() => act(selected.id, { action: "needs_info", reason: rejectNotes || "More information needed" })}>Need info</Button>
                <Button variant="danger" loading={actionLoading} onClick={handleReject} icon={<XCircle size={14} />}>Reject</Button>
              </>
            )}
            {selected && selected.status === "approved" && selectedPayable && (
              <Button loading={actionLoading} onClick={() => act(selected.id, { action: "pay" })} icon={<DollarSign size={14} />}>Mark as paid</Button>
            )}
            {isMine && selected?.status === "needs_info" && (
              <Button loading={actionLoading} onClick={() => act(selected.id, { action: "resubmit" })}>Resubmit</Button>
            )}
            {canReview && selected && (
              <Button variant="danger" loading={actionLoading} onClick={() => deleteReimbursement(selected.id)} icon={<XCircle size={14} />}>Delete</Button>
            )}
            <Button variant="secondary" onClick={() => { setSelected(null); setRejectNotes(""); }} className="ml-auto">Close</Button>
          </div>
        }
      >
        {selected && (
          <div className="space-y-3">
            <div className="flex justify-between items-start">
              <div>
                <p className="text-2xl font-bold text-foreground">{formatCurrency(Number(selected.amount))}</p>
                <p className="text-sm text-muted-foreground">{selected.category}</p>
              </div>
              <Badge label={selected.status.replace("_", " ")} color={STATUS_COLOR[selected.status] as "green"} />
            </div>
            {quick && <ReimbursementTracker r={selected} />}
            {quick && orgId && (
              <ReimbursementThread
                key={selected.id}
                requestId={selected.id}
                status={selected.status}
                isRequester={isMine}
                onAnswered={(now) => {
                  if (now) toast.success("Answer sent");
                  load(orgId);
                }}
              />
            )}

            <div className="p-3 rounded-lg border border-border space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Approvals</p>
              <div className="flex gap-1.5 flex-wrap"><ApprovalChips r={selected} /></div>
              <p className="text-xs text-muted-foreground">
                {Number(selected.amount) > thresholdOf(selected)
                  ? `Over ${formatCurrency(thresholdOf(selected))}: treasurer and president approval, from two different people.`
                  : `Up to ${formatCurrency(thresholdOf(selected))}: treasurer approval is enough.`}
                {selectedNext ? ` ${selectedNext}.` : ""}
              </p>
              {isMine && selected.status === "submitted" && (
                <p className="text-xs text-muted-foreground">You can&apos;t approve your own request.</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-2 bg-surface-1 rounded"><p className="text-xs text-muted-foreground">Submitted by</p><p className="text-sm font-medium">{selected.submitted_by_name ?? "—"}</p></div>
              <div className="p-2 bg-surface-1 rounded"><p className="text-xs text-muted-foreground">Date</p><p className="text-sm font-medium">{formatDate(selected.created_at)}</p></div>
            </div>

            {canReview && selected.status !== "paid" && selected.status !== "rejected" ? (
              <Select
                label="Budget line"
                value={selected.budget_line_id ?? ""}
                disabled={actionLoading}
                onChange={(e) => act(selected.id, { action: "set_budget_line", budgetLineId: e.target.value || null }, true)}
                placeholder="Not linked (counts under Reimbursements)"
                options={[
                  ...selectedLines.map((l) => ({ value: l.id, label: lineLabel(l) })),
                  ...(selected.budget_line && !selectedLines.some((l) => l.id === selected.budget_line_id)
                    ? [{ value: selected.budget_line.id, label: lineLabel(selected.budget_line) }]
                    : []),
                ]}
              />
            ) : selected.budget_line ? (
              <p className="text-sm"><span className="text-muted-foreground">Budget line:</span> {lineLabel(selected.budget_line)}</p>
            ) : null}

            {selected.receipt_url ? (
              <button
                type="button"
                disabled={openingReceipt}
                onClick={() => openReceipt(selected.id)}
                className="flex w-full items-center gap-2 text-sm text-primary hover:underline p-3 rounded-lg border border-border hover:bg-surface-1 disabled:opacity-50"
              >
                <Receipt size={16} />
                {openingReceipt ? "Opening receipt…" : "View receipt"}
              </button>
            ) : (
              <div className="p-3 rounded-lg border border-dashed border-border text-sm text-muted-foreground space-y-2">
                <p>No receipt yet. It can&apos;t be approved until one is attached.</p>
                {isMine && ["submitted", "needs_info"].includes(selected.status) && (
                  <>
                    <Button size="sm" variant="secondary" icon={<Upload size={14} />} loading={actionLoading} onClick={() => attachRef.current?.click()}>
                      Attach receipt
                    </Button>
                    <input
                      ref={attachRef}
                      type="file"
                      className="hidden"
                      aria-label="Receipt file"
                      accept="image/*,application/pdf"
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) attachReceipt(f); e.target.value = ""; }}
                    />
                  </>
                )}
              </div>
            )}
            {canReview && !isMine && ["submitted", "needs_info"].includes(selected.status) && (
              <Textarea
                label="Notes for member (reject / need info)"
                placeholder="What receipt or detail is missing?"
                value={rejectNotes}
                onChange={(e) => setRejectNotes(e.target.value)}
              />
            )}
            {/* With the thread, a question shows there; only the reason for a refusal shows here. */}
            {selected.rejection_reason && (!quick || selected.status === "rejected") && (
              <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900 text-sm text-red-700">
                {selected.rejection_reason}
              </div>
            )}
            {!hasReceipt(selected) && canReview && !isMine && selected.status === "submitted" && (
              <p className="text-xs text-muted-foreground">Use “Need info” to ask the requester for the receipt.</p>
            )}
          </div>
        )}
      </Modal>
      {orgId && quick && (
        <ReimbursementSheet
          key={`${orgId}-${quickRound}`}
          open={quickOpen}
          onClose={() => setQuickOpen(false)}
          orgId={orgId}
          upload={uploadForSheet}
          onMore={(values) => {
            const next = fullFormFromSheet(values, mileageRate);
            setForm(next.form);
            setReceiptFile(next.receiptFile);
            setQuickOpen(false);
            setQuickRound((n) => n + 1);
            setSubmitOpen(true);
          }}
          events={events}
          mileageRate={mileageRate}
          onUnclear={() => load(orgId)}
          onAlreadySent={(message) => {
            toast.error(message);
            setTab("pending");
            load(orgId);
          }}
          onShowRequests={() => {
            setQuickOpen(false);
            setTab("pending");
            load(orgId);
          }}
          onSent={() => {
            toast.success("Request sent to the treasurer");
            setTab("pending");
            load(orgId);
          }}
        />
      )}
    </div>
  );
}
