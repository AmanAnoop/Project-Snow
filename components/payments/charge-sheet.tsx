"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Input, QuickSheet, type QuickStep } from "@/components/ui";
import { amountProblem, parseAmount } from "@/components/reimbursements/reimbursement-sheet";
import { isPastDateKey } from "@/lib/datetime";
import { formatDate } from "@/lib/utils";

export interface ChargeValues {
  title: string;
  amount: string;
  /** YYYY-MM-DD, or empty for no due date. */
  dueDate: string;
  noDate: boolean;
}

export interface ChargeSheetProps {
  open: boolean;
  onClose: () => void;
  orgId: string;
  timeZone: string;
  onCharged: (message: string) => void;
  /** Close this sheet and open the full form (repeats, late fee, kind), carrying what was entered. */
  onMore: (values: ChargeValues) => void;
}

const EMPTY: ChargeValues = { title: "Semester dues", amount: "", dueDate: "", noDate: false };
const members = (n: number) => `${n} ${n === 1 ? "member" : "members"}`;
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

/**
 * Charge everyone in three answers, then a review (#293). The review shows the
 * server's count, and the server charges nobody if that count has changed.
 * Trying again after a lost answer sends the same key, so nobody is charged twice.
 */
export function ChargeSheet({ open, onClose, orgId, timeZone, onCharged, onMore }: ChargeSheetProps) {
  const [count, setCount] = useState<number | null>(null);
  const [countError, setCountError] = useState<string | null>(null);
  // From the moment a charge is sent until it is certain that nobody was charged,
  // the full form could make a second one. The ref is for a tap in the same instant.
  const [locked, setLocked] = useState(false);
  const lock = useRef(false);
  const setLock = (on: boolean) => { lock.current = on; setLocked(on); };
  /** The server's words when the same charge was just made, here or on another phone. */
  const [justCharged, setJustCharged] = useState<{ id: string; words: string } | null>(null);
  const request = useRef(0);

  const post = useCallback((body: object) => fetch("/api/payments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgId, ...body }),
  }), [orgId]);

  const check = useCallback(async () => {
    const mine = ++request.current;
    setCount(null);
    setCountError(null);
    let problem = "Couldn't count who this charges. Try again.";
    try {
      // The count needs no answers yet, so it is ready by the time they are given.
      const res = await post({ title: "count", amount: 1, preview: true });
      const data = (await res.json().catch(() => null)) as { members?: number; error?: string } | null;
      if (mine !== request.current) return;
      if (res.ok && typeof data?.members === "number") {
        setCount(data.members);
        return;
      }
      problem = data?.error || problem;
    } catch { /* said below */ }
    if (mine === request.current) setCountError(problem);
  }, [post]);

  useEffect(() => {
    setJustCharged(null);
    if (open) void check();
    else request.current += 1;
  }, [open, check]);

  // A yes to charging again is for the charge that was shown. Any change takes it back.
  const change = (set: (v: Partial<ChargeValues>) => void) => (v: Partial<ChargeValues>) => { setJustCharged(null); set(v); };

  const steps: QuickStep<ChargeValues>[] = [
    {
      id: "title",
      question: "What is it for?",
      help: "Members see this name on their Dues page.",
      content: ({ values, set }) => (
        <Input label="Name of the charge" maxLength={200} value={values.title} onChange={(e) => change(set)({ title: e.target.value })} />
      ),
      check: (v) => (v.title.trim() ? undefined : "Give the charge a name, like Semester dues."),
    },
    {
      id: "amount",
      question: "How much does each member owe?",
      content: ({ values, set }) => (
        <Input label="Amount for each member" inputMode="decimal" autoComplete="off" placeholder="300" value={values.amount} onChange={(e) => change(set)({ amount: e.target.value })} />
      ),
      check: (v) => (parseAmount(v.amount) !== null && Number(parseAmount(v.amount)) > 100_000 ? "That's more than one charge can be. Check the amount." : amountProblem(v.amount)),
    },
    {
      id: "due",
      question: "When is it due?",
      content: ({ values, set, next }) => (
        <div className="space-y-2">
          <Input label="Due date" type="date" value={values.dueDate} onChange={(e) => change(set)({ dueDate: e.target.value, noDate: false })} />
          <Button type="button" variant="ghost" className="min-h-11 px-0" onClick={() => { change(set)({ dueDate: "", noDate: true }); next(); }}>No due date</Button>
        </div>
      ),
      check: (v) => {
        if (!v.dueDate) return v.noDate ? undefined : "Pick a day, or tap No due date.";
        return isPastDateKey(v.dueDate, timeZone) ? "That day has passed, so everyone would be late at once. Pick a later one." : undefined;
      },
    },
    {
      id: "review",
      question: count === null ? (countError ? "Couldn't count your members" : "Counting your members…") : justCharged ? `Charge ${members(count)} again?` : `Charge ${members(count)}?`,
      help: countError ?? justCharged?.words ?? "It shows on each member's Dues page right away. No card is charged.",
      content: ({ values }) => {
        const amount = Number(parseAmount(values.amount) ?? 0);
        const rows: Array<[string, string]> = [
          ["For", values.title.trim()],
          ["Each member owes", dollars.format(amount)],
          ["Due", values.dueDate ? formatDate(values.dueDate) : "No due date"],
          ...(count !== null ? [["In all", dollars.format((Math.round(amount * 100) * count) / 100)] as [string, string]] : []),
        ];
        return (
          <div className="space-y-3">
            <dl className="divide-y divide-border rounded-control border border-border">
              {rows.map(([name, value]) => (
                <div key={name} className="flex items-baseline justify-between gap-4 px-4 py-3 text-sm">
                  <dt className="text-muted">{name}</dt>
                  <dd className="min-w-0 break-words text-right font-medium text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
            {!locked && <Button type="button" variant="ghost" className="min-h-11 px-0" onClick={() => { if (!lock.current) onMore(values); }}>Add a late fee or repeat it</Button>}
          </div>
        );
      },
      check: () => {
        if (count === 0) return "There are no active members to charge yet.";
        if (count !== null) return undefined;
        if (countError) {
          void check();
          return "Counting again…";
        }
        return "Still counting who this charges.";
      },
    },
  ];

  return (
    <QuickSheet<ChargeValues>
      open={open}
      onClose={onClose}
      title="New charge"
      initial={EMPTY}
      steps={steps}
      submitLabel={count === null ? (countError ? "Count again" : "Charge members") : `Charge ${members(count)}${justCharged ? " again" : ""}`}
      onSubmit={async (values, { clientKey }) => {
        const unsure = "We couldn't confirm it saved. Try again: nobody is charged twice.";
        const wasLocked = lock.current;
        setLock(true);
        let res: Response;
        try {
          res = await post({ title: values.title.trim(), amount: Number(parseAmount(values.amount)), dueDate: values.dueDate || undefined, requestKey: clientKey, expectedCount: count, ...(justCharged ? { againAfter: justCharged.id } : {}) });
        } catch {
          return unsure;
        }
        const data = (await res.json().catch(() => null)) as { members?: number; membersCharged?: number; justCharged?: string; error?: string } | null;
        if (res.status === 409 && typeof data?.members === "number") setCount(data.members);
        if (res.status >= 500) return unsure;
        if (!res.ok) {
          // The server refused, so this try charged nobody. An earlier one that went unanswered may have.
          if (!wasLocked) setLock(false);
          if (data?.justCharged) setJustCharged({ id: data.justCharged, words: data.error ?? "The same charge was made a few minutes ago." });
          return data?.error || "Nobody was charged. Try again.";
        }
        if (typeof data?.membersCharged !== "number") return unsure;
        setLock(false);
        onCharged(`Charged ${members(data.membersCharged)} ${dollars.format(Number(parseAmount(values.amount)))} each.`);
        return undefined;
      }}
    />
  );
}
