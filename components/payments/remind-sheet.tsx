"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { QuickChoices, QuickSheet } from "@/components/ui/quick-sheet";

type Audience = "all_unpaid" | "overdue_only";
interface Counts { people: number; late: number; onPlan: number }

export interface RemindSheetProps {
  open: boolean;
  onClose: () => void;
  orgId: string;
  onSent: (message: string) => void;
  /** Some people got it and some didn't. Sending again would reach the first ones twice. */
  onPartlySent: (message: string) => void;
  /** It may or may not have gone out. The sheet closes rather than offer the same send again. */
  onUnsure: () => void;
  /** Open the full form, to pick people or change the message. */
  onMore?: () => void;
}

const members = (n: number) => `${n} ${n === 1 ? "member" : "members"}`;
const CHECK_FAILED = "Couldn't check who this goes to. Try again.";

/**
 * Remind everyone who owes: see the count, then send (#293). The number comes
 * from the server and the send must match it. People on a payment plan are
 * left out, and each person gets one message however many charges they have.
 */
export function RemindSheet({ open, onClose, orgId, onSent, onPartlySent, onUnsure, onMore }: RemindSheetProps) {
  const [counts, setCounts] = useState<Counts | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [audience, setAudience] = useState<Audience>("all_unpaid");
  const request = useRef(0);
  // While a reminder is on its way, the full form could send a second one. The ref is for a tap in the same instant.
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const setLock = (on: boolean) => { lock.current = on; setSending(on); };

  const post = useCallback((body: object) => fetch("/api/payments/remind", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgId, sendVia: "both", includePaymentPlans: false, ...body }),
  }), [orgId]);

  const check = useCallback(async () => {
    const mine = ++request.current;
    setCounts(null);
    setCheckError(null);
    setAudience("all_unpaid");
    let problem: string = CHECK_FAILED;
    try {
      const res = await post({ audience: "all_unpaid", preview: true });
      const data = (await res.json().catch(() => null)) as (Partial<Counts> & { error?: string }) | null;
      if (mine !== request.current) return;
      if (res.ok && typeof data?.people === "number") {
        setCounts({ people: data.people, late: data.late ?? 0, onPlan: data.onPlan ?? 0 });
        return;
      }
      problem = data?.error || CHECK_FAILED;
    } catch { /* said below */ }
    if (mine === request.current) setCheckError(problem);
  }, [post]);

  useEffect(() => {
    if (open) void check();
    else request.current += 1;
  }, [open, check]);

  const count = counts && (audience === "overdue_only" ? counts.late : counts.people);
  const choose = counts !== null && counts.late > 0 && counts.late < counts.people;

  return (
    <QuickSheet<Record<string, never>>
      open={open}
      onClose={onClose}
      title="Dues reminder"
      initial={{}}
      submitLabel={count === 0 || checkError ? "Check again" : count === null ? "Send reminder" : `Send to ${members(count)}`}
      steps={[
        {
          id: "review",
          question: count === null ? (checkError ? "Couldn't count who owes" : "Checking who owes…")
            : count === 0 ? "Nobody to remind"
              : `Remind ${members(count)} who ${audience === "overdue_only" ? (count === 1 ? "is late" : "are late") : count === 1 ? "owes" : "owe"}?`,
          help: checkError ?? (count === 0 ? (counts?.onPlan ? "Everyone who owes is on a payment plan." : "Nobody owes anything right now.") : "One message each, in the app and by email, with everything they owe. No texts."),
          content: () => (
            <div className="space-y-3">
              {choose && (
                <QuickChoices<Audience>
                  label="Who to remind"
                  value={audience}
                  options={[
                    { value: "all_unpaid", label: "Everyone who owes", detail: members(counts.people) },
                    { value: "overdue_only", label: "Only people who are late", detail: members(counts.late) },
                  ]}
                  onChange={setAudience}
                />
              )}
              {counts !== null && counts.people > 0 && counts.onPlan > 0 && (
                <p className="text-[13px] text-muted">{members(counts.onPlan)} on a payment plan {counts.onPlan === 1 ? "is" : "are"} left out.</p>
              )}
              {onMore && <Button type="button" variant="ghost" className="min-h-11 px-0" disabled={sending} onClick={() => { if (!lock.current) onMore(); }}>Pick people or change the message</Button>}
            </div>
          ),
          check: () => {
            if (count) return undefined;
            // With nobody to send to, or after a failed check, the button checks again.
            if (checkError || count === 0) {
              void check();
              return "Checking again…";
            }
            return "Still checking who this goes to.";
          },
        },
      ]}
      onSubmit={async () => {
        setLock(true);
        try {
          return await send();
        } finally {
          setLock(false);
        }
      }}
    />
  );

  async function send(): Promise<string | undefined> {
    let res: Response;
    try {
      res = await post({ audience, expectedCount: count });
    } catch {
      // It may have gone out. Don't offer the same send again from here.
      onUnsure();
      return undefined;
    }
    if (res.status >= 500) {
      onUnsure();
      return undefined;
    }
    const data = (await res.json().catch(() => null)) as { people?: number; late?: number; onPlan?: number; error?: string; reminded?: number; notReached?: number; message?: string } | null;
    if (res.status === 409) {
      const people = data?.people;
      if (typeof people === "number") {
        setCounts((c) => (audience === "overdue_only"
          ? { people: Math.max(c?.people ?? 0, people), late: people, onPlan: c?.onPlan ?? 0 }
          : { people, late: data?.late ?? 0, onPlan: data?.onPlan ?? 0 }));
      }
      return data?.error || "The number of people changed. Check and send again.";
    }
    if (!res.ok) return data?.error || "The reminder wasn't sent. Try again.";
    // A 200 only means the server tried. What it says decides.
    if (typeof data?.reminded !== "number" || typeof data.notReached !== "number") {
      onUnsure();
      return undefined;
    }
    const message = data.message || `Reminded ${members(data.reminded)}.`;
    if (data.reminded === 0) return message;
    if (data.notReached > 0) onPartlySent(message);
    else onSent(message);
    return undefined;
  }
}
