"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, FileText } from "lucide-react";
import { Button, Input, QuickSheet, Select, Textarea, type QuickStep } from "@/components/ui";

/**
 * Ask for your money back in three steps (#294): a photo of the receipt, the
 * amount and what it was for, then a last look before it goes to the
 * treasurer. The receipt can come later, but nobody can approve it until it
 * does. Officers set the budget line when they review it.
 */

export const REIMBURSEMENT_CATEGORIES = [
  "Food & catering", "Venue / facility", "Transportation",
  "Security", "Decorations", "Printing & materials",
  "Equipment", "Hotel / lodging", "Entertainment",
  "Philanthropy", "Recruitment", "Technology", "Other",
] as const;

export interface ReimbursementValues {
  file: File | null;
  later: boolean;
  amount: string;
  description: string;
  category: string;
  eventId: string;
  /** Gas worked out from miles at the chapter's rate (#300). */
  byMiles: boolean;
  miles: string;
}

const EMPTY: ReimbursementValues = { file: null, later: false, amount: "", description: "", category: "Food & catering", eventId: "", byMiles: false, miles: "" };
const MAX_BYTES = 10 * 1024 * 1024;
/** What the receipts bucket takes (migration 003). */
const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

/** Spaces at the ends and one dollar sign in front are fine. Anything else stays, so "12$50", "$ 24" or "1 200" is refused. */
function amountText(raw: string): string {
  return raw.trim().replace(/^\$/, "");
}

/**
 * The amount typed, as dollars and cents, or null when it isn't one.
 * Commas only count as thousands (1,200.50), so "12,50" is never read as 1250.
 */
export function parseAmount(raw: string): string | null {
  const text = amountText(raw);
  const normal = text.startsWith(".") ? `0${text}` : text;
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(normal)) return null;
  const plain = normal.replace(/,/g, "");
  return Number(plain) > 0 ? plain : null;
}

/**
 * Whole or tenths of a mile, more than zero and under 5,000. Commas only
 * count as thousands (1,200), so "12,5" is never read as 125.
 */
export function parseMiles(raw: string): number | null {
  // Spaces only at the ends, as with amounts, so "12 0" is refused rather than read as 120.
  const text = raw.trim();
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d)?$/.test(text)) return null;
  const miles = Number(text.replace(/,/g, ""));
  return miles > 0 && miles < 5000 ? miles : null;
}

export function milesProblem(raw: string): string | undefined {
  if (/^\d+,\d$/.test(raw.trim())) return "Use a dot for tenths, like 12.5.";
  return parseMiles(raw) === null ? "Enter whole miles or tenths, like 120 or 12.5." : undefined;
}

/**
 * Miles times the chapter's rate, to the cent, half a cent rounding up, as
 * text for the request. Worked out in whole numbers (tenths of a mile times
 * thousandths of a dollar), so no rate is ever a cent short.
 */
export function mileageAmount(miles: number, rate: number): string {
  const tenths = Math.round(miles * 10);
  const thousandths = Math.round(rate * 1000);
  const cents = Math.floor((tenths * thousandths + 50) / 100);
  return (cents / 100).toFixed(2);
}

/** A rate per mile as set, up to a tenth of a cent: $0.655. */
export function formatRate(rate: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(rate);
}

export function amountProblem(raw: string): string | undefined {
  const text = amountText(raw);
  if (/^\d+,\d{2}$/.test(text)) return "Use a dot for cents, like 12.50.";
  const amount = parseAmount(raw);
  if (amount === null) return "Enter the amount, like 24.50.";
  if (Number(amount) > 100_000) return "That's more than one request can be. Check the amount.";
  return undefined;
}

/** Always shows cents, so 24.5 reads $24.50. */
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

/**
 * What the full form starts with after More options. An amount the sheet
 * wouldn't take is left empty, because the full form would otherwise save
 * a different number than the one typed.
 */
export function fullFormFromSheet(values: ReimbursementValues, mileageRate: number | null = null) {
  const rate = mileageRate && mileageRate > 0 ? mileageRate : null;
  if (rate !== null && values.byMiles) {
    // Gas by miles: the full form has no miles field, so it gets the worked-out amount and says how.
    const miles = parseMiles(values.miles);
    return {
      form: {
        amount: miles === null ? "" : mileageAmount(miles, rate),
        category: "Transportation",
        description: miles === null ? values.description : `${values.description.trim()} (${miles} miles at ${formatRate(rate)} a mile)`,
        eventId: values.eventId,
        receiptUrl: "",
        budgetLineId: "",
      },
      receiptFile: values.file,
    };
  }
  return {
    form: {
      amount: parseAmount(values.amount) ?? "",
      category: values.category,
      description: values.description,
      eventId: values.eventId,
      receiptUrl: "",
      budgetLineId: "",
    },
    receiptFile: values.file,
  };
}

const UNCLEAR = "Couldn't tell if it went through. Tap Send request again to check your requests first, so it isn't sent twice.";

export type UploadResult = { ok: true; path: string } | { ok: false; error: string };

export interface ReimbursementSheetProps {
  open: boolean;
  onClose: () => void;
  orgId: string;
  /** Saves the receipt privately for this chapter and returns where it went. */
  upload: (file: File) => Promise<UploadResult>;
  /** This chapter's events, to put the request on one. */
  events?: Array<{ id: string; title: string }>;
  /** Dollars per mile for gas, set by the chapter. Without one, gas is typed as an amount. */
  mileageRate?: number | null;
  onSent: () => void;
  /** When it's unclear whether it went through: reload the list so they can check. */
  onUnclear?: () => void;
  /** Close this sheet and open the full form, which also has the budget line, carrying what was entered. */
  onMore?: (values: ReimbursementValues) => void;
  /**
   * After a send whose result was unclear: whether that request was saved after all.
   * True when it was, false when it wasn't, null when this couldn't be checked.
   */
  findSent?: (sent: SentRequest) => Promise<boolean | null>;
}

/** What a send that may have gone through asked for, to look for it in the person's requests. */
export interface SentRequest {
  amount: string;
  description: string;
  /** How far back to look, as an ISO time: a day before it was sent, so a phone clock that's off can't hide it. */
  since: string;
}

/** Whether the person's own requests include the one that may have gone through. */
export function includesSent(
  rows: Array<{ submitted_by: string; amount: number | string; description: string; created_at: string }>,
  userId: string,
  sent: SentRequest,
): boolean {
  const since = Date.parse(sent.since);
  return rows.some((r) =>
    r.submitted_by === userId
    && Number(r.amount) === Number(sent.amount)
    && r.description === sent.description
    && Date.parse(r.created_at) >= since);
}

function useObjectUrl(file: File | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) { setUrl(null); return; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

function ReceiptPreview({ file }: { file: File }) {
  const url = useObjectUrl(file);
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="Your receipt" className="max-h-56 w-full rounded-control border border-border object-contain" />
  ) : (
    <p className="flex items-center gap-2 rounded-control border border-border p-3 text-sm text-foreground">
      <FileText size={16} aria-hidden /> {file.name}
    </p>
  );
}

export function ReimbursementSheet({ open, onClose, orgId, upload, events = [], mileageRate = null, onSent, onUnclear, onMore, findSent }: ReimbursementSheetProps) {
  const rate = mileageRate && mileageRate > 0 ? mileageRate : null;
  const byMiles = (v: ReimbursementValues) => rate !== null && v.byMiles;
  /** The amount that will be sent, as text, or null when it isn't valid yet. */
  const finalAmount = (v: ReimbursementValues): string | null => {
    if (!byMiles(v)) return parseAmount(v.amount);
    const miles = parseMiles(v.miles);
    return miles === null ? null : mileageAmount(miles, rate!);
  };
  const finalCategory = (v: ReimbursementValues) => (byMiles(v) ? "Transportation" : v.category);
  const finalDescription = (v: ReimbursementValues) =>
    byMiles(v) ? `${v.description.trim()} (${parseMiles(v.miles)} miles at ${formatRate(rate!)} a mile)` : v.description.trim();
  // The receipt already saved, so a second try doesn't upload it again.
  const saved = useRef<{ file: File; path: string } | null>(null);
  // A send that may have gone through. Nothing is sent again until it has been looked for.
  const uncertain = useRef<SentRequest | null>(null);
  // Moving to the full form while a request is on its way could send it twice.
  const [sending, setSending] = useState(false);
  // After "couldn't tell if it went through", the full form would send it again without this request's key.
  const [unclear, setUnclear] = useState(false);
  const more = (values: ReimbursementValues) =>
    onMore && unclear ? (
      <p className="text-[13px] text-muted">Check your requests before using the full form, in case this one went through.</p>
    ) : onMore ? (
      <Button
        type="button"
        variant="ghost"
        className="h-auto w-full flex-col items-start gap-0.5 whitespace-normal py-2 text-left"
        disabled={sending}
        onClick={() => onMore(values)}
      >
        <span className="text-[13px]">More options</span>
        <span className="text-[12px] font-normal text-muted">Pick a budget line in the full form</span>
      </Button>
    ) : null;

  const steps: QuickStep<ReimbursementValues>[] = [
    {
      id: "photo",
      question: "Add a photo of the receipt",
      help: "Take a photo or pick one. A PDF works too.",
      content: ({ values, set, next }) => (
        <div className="space-y-3">
          <input
            id="reimb-sheet-photo"
            type="file"
            accept={RECEIPT_TYPES.join(",")}
            className="peer sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null;
              e.target.value = "";
              if (file) set({ file, later: false });
            }}
          />
          <label
            htmlFor="reimb-sheet-photo"
            className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-control border-2 border-dashed border-border p-4 text-center text-sm font-medium text-foreground hover:bg-bg-subtle peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--color-org-primary)]"
          >
            <Camera size={20} aria-hidden />
            {values.file ? "Choose a different photo" : "Take or choose a photo"}
          </label>
          {values.file && <ReceiptPreview file={values.file} />}
          {!values.file && (
            <button
              type="button"
              onClick={() => { set({ later: true }); next(); }}
              className="inline-flex min-h-11 items-center border-0 bg-transparent p-0 text-sm font-medium text-muted underline underline-offset-4"
            >
              I&apos;ll add the receipt later
            </button>
          )}
        </div>
      ),
      check: (v) => {
        if (v.file && v.file.size > MAX_BYTES) return "That file is over 10 MB. Try a smaller photo.";
        if (v.file && !RECEIPT_TYPES.includes(v.file.type)) return "Use a JPG, PNG or WebP photo, or a PDF.";
        if (!v.file && !v.later) return "Add a photo of the receipt, or tap \u201cI'll add the receipt later\u201d.";
        return undefined;
      },
    },
    {
      id: "amount",
      question: "How much, and what was it for?",
      content: ({ values, set }) => (
        <div className="space-y-3">
          {rate !== null && (
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-foreground">
              <input
                type="checkbox"
                className="size-5 rounded"
                checked={values.byMiles}
                onChange={(e) => set({ byMiles: e.target.checked })}
              />
              Pay me for miles driven ({formatRate(rate)} a mile)
            </label>
          )}
          {byMiles(values) ? (
            <div className="space-y-1">
              <Input
                label="Miles driven"
                inputMode="decimal"
                autoComplete="off"
                placeholder="120"
                value={values.miles}
                onChange={(e) => set({ miles: e.target.value })}
              />
              <p className="text-[13px] text-muted" aria-live="polite">
                {parseMiles(values.miles) !== null
                  ? `That's ${dollars.format(Number(finalAmount(values)))}.`
                  : "Enter whole miles or tenths, like 120 or 12.5."}
              </p>
            </div>
          ) : (
            <Input
              label="Amount"
              inputMode="decimal"
              autoComplete="off"
              placeholder="24.50"
              value={values.amount}
              onChange={(e) => set({ amount: e.target.value })}
            />
          )}
          <Textarea
            label="What was it for?"
            rows={2}
            placeholder="Pizza for chapter meeting"
            maxLength={300}
            value={values.description}
            onChange={(e) => set({ description: e.target.value })}
          />
{!byMiles(values) && (
                      <Select
              label="Kind of expense"
              value={values.category}
              onChange={(e) => set({ category: e.target.value })}
              options={REIMBURSEMENT_CATEGORIES.map((c) => ({ value: c, label: c }))}
            />
          )}
          {events.length > 0 && (
            <Select
              label="For an event? (optional)"
              value={values.eventId}
              onChange={(e) => set({ eventId: e.target.value })}
              placeholder="No event"
              options={events.map((ev) => ({ value: ev.id, label: ev.title }))}
            />
          )}
          {more(values)}
        </div>
      ),
      check: (v) => {
        if (byMiles(v)) {
          const problem = milesProblem(v.miles);
          if (problem) return problem;
          if (Number(finalAmount(v)) > 100_000) return "That's more than one request can be. Check the miles.";
        } else {
          const problem = amountProblem(v.amount);
          if (problem) return problem;
        }
        return v.description.trim() ? undefined : "Say what it was for.";
      },
    },
    {
      id: "review",
      question: "Send it to the treasurer?",
      content: ({ values }) => (
        <div className="space-y-3">
          <div className="rounded-control border border-border p-3">
            <p className="text-2xl font-semibold tabular-nums text-foreground">
              {dollars.format(Number(finalAmount(values) ?? 0))}
            </p>
            {byMiles(values) && (
              <p className="text-xs text-muted">{parseMiles(values.miles)} miles at {formatRate(rate!)} a mile</p>
            )}
            <p className="text-sm text-foreground">{values.description.trim()}</p>
            <p className="text-xs text-muted">
              {finalCategory(values)}
              {values.eventId && events.find((ev) => ev.id === values.eventId) ? ` · ${events.find((ev) => ev.id === values.eventId)!.title}` : ""}
            </p>
          </div>
          {values.file ? (
            <ReceiptPreview file={values.file} />
          ) : (
            <p className="text-[13px] text-warning">No receipt yet. Nobody can approve it until you add one from the request.</p>
          )}
          <p className="text-[13px] text-muted">You can follow it here: sent, approved, then paid.</p>
          {more(values)}
        </div>
      ),
    },
  ];

  async function submit(values: ReimbursementValues, { clientKey }: { clientKey: string }): Promise<string | undefined> {
    setSending(true);
    try {
      const reason = await send(values, clientKey);
      // Until the unclear send has been found or ruled out, the full form could send it again.
      setUnclear(uncertain.current !== null);
      return reason;
    } finally {
      setSending(false);
    }
  }

  async function send(values: ReimbursementValues, clientKey: string): Promise<string | undefined> {
    if (uncertain.current && findSent) {
      let found: boolean | null;
      try {
        found = await findSent(uncertain.current);
      } catch {
        found = null;
      }
      if (found === null) return "Couldn't check your requests yet. Try again in a moment, before sending it again.";
      const first = uncertain.current;
      uncertain.current = null;
      if (found) {
        const same = finalAmount(values) === first.amount && finalDescription(values) === first.description;
        if (!same) {
          // They changed it after the unclear try. The first one was saved, so ask before adding a second.
          onUnclear?.();
          return `Your first request, ${dollars.format(Number(first.amount))} for \u201c${first.description}\u201d, went through. To send this one as well, tap Send request again.`;
        }
        // It went through the first time. Don't send a second one.
        saved.current = null;
        onSent();
        return undefined;
      }
    }
    let receiptUrl: string | null = null;
    if (values.file) {
      if (saved.current?.file === values.file) {
        receiptUrl = saved.current.path;
      } else {
        let result: UploadResult;
        try {
          result = await upload(values.file);
        } catch {
          return "The receipt didn't upload. Check your connection and try again.";
        }
        if (!result.ok) return result.error;
        saved.current = { file: values.file, path: result.path };
        receiptUrl = result.path;
      }
    }
    const body = {
      orgId,
      amount: finalAmount(values),
      category: finalCategory(values),
      description: finalDescription(values),
      eventId: values.eventId || null,
      receiptUrl,
      // The same on every try of this request, so the server can save it once (#211).
      client_key: clientKey,
    };
    // A day back, so a phone clock that's off can't hide a request that was saved.
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const unclear = () => {
      // Keep the first unclear try: that's the one that may have been saved.
      uncertain.current ??= { amount: body.amount ?? "", description: body.description, since };
      onUnclear?.();
      return UNCLEAR;
    };
    let res: Response;
    try {
      res = await fetch("/api/reimbursements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      return unclear();
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (res.status === 401) return "You've been signed out. Sign in again, then send it.";
      if (res.status === 403) return "You can't ask for money back in this chapter.";
      if (res.status < 500) return data?.error ?? "The request wasn't sent. Check it and try again.";
      // Only the app's own error means nothing was saved; a timeout further along may have saved it.
      if (data?.error) return "The request wasn't sent. Try again.";
      return unclear();
    }
    saved.current = null;
    onSent();
    return undefined;
  }

  return (
    <QuickSheet
      open={open}
      onClose={onClose}
      title="Get paid back"
      initial={EMPTY}
      steps={steps}
      submitLabel="Send request"
      onSubmit={submit}
    />
  );
}
