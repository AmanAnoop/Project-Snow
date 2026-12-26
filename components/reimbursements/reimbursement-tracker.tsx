"use client";

import { Check } from "lucide-react";
import { formatDate } from "@/lib/utils";
import type { Reimbursement } from "@/types";

/**
 * Where a reimbursement is, like a package: Sent, Approved, Paid (#294).
 * "Needs info" and "Not approved" show under the step they stopped at, with
 * the officer's words.
 */

type Step = { key: "sent" | "approved" | "paid"; label: string; at: string | null };

function latest(...dates: Array<string | null | undefined>): string | null {
  const real = dates.filter((d): d is string => Boolean(d)).sort();
  return real.length ? real[real.length - 1] : null;
}

export function trackerSteps(r: Reimbursement): { steps: Step[]; reached: number } {
  const approvedAt = latest(r.treasurer_approved_at, r.president_approved_at, r.reviewed_at);
  const approved = r.status === "approved" || r.status === "paid";
  const paid = r.status === "paid";
  const steps: Step[] = [
    { key: "sent", label: "Sent", at: r.created_at ?? null },
    { key: "approved", label: "Approved", at: approved ? approvedAt : null },
    { key: "paid", label: "Paid", at: paid ? (r.paid_at ?? null) : null },
  ];
  return { steps, reached: paid ? 2 : approved ? 1 : 0 };
}

export function ReimbursementTracker({ r, compact = false }: { r: Reimbursement; compact?: boolean }) {
  const { steps, reached } = trackerSteps(r);
  const stopped = r.status === "needs_info" || r.status === "rejected";
  return (
    <div className={compact ? "mt-2" : "space-y-2"}>
      <ol aria-label="Where this request is" className="m-0 flex list-none items-start gap-0 p-0">
        {steps.map((step, i) => {
          const done = i <= reached;
          const current = i === reached;
          return (
            <li key={step.key} aria-current={current ? "step" : undefined} className="flex flex-1 flex-col items-start">
              <div className="flex w-full items-center">
                <span
                  className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full ${done ? "bg-foreground text-bg" : "border border-border bg-bg-raised"}`}
                  aria-hidden
                >
                  {done && <Check size={12} />}
                </span>
                {i < steps.length - 1 && <span className={`mx-1 h-px flex-1 ${i < reached ? "bg-foreground" : "bg-border"}`} aria-hidden />}
              </div>
              <span className={`mt-1 text-[11px] ${done ? "font-medium text-foreground" : "text-muted"}`}>
                {step.label}
                <span className="sr-only">{done ? ", done" : stopped ? ", stopped" : ", not yet"}</span>
              </span>
              {!compact && step.at && done && <span className="text-[11px] text-muted">{formatDate(step.at)}</span>}
            </li>
          );
        })}
      </ol>
      {stopped && (
        <p className={`text-xs ${r.status === "rejected" ? "text-error" : "text-warning"} ${compact ? "mt-1" : ""}`}>
          {r.status === "needs_info" ? "Needs info" : "Not approved"}
          {r.rejection_reason ? `: ${r.rejection_reason}` : ""}
        </p>
      )}
    </div>
  );
}
