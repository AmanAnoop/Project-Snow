"use client";

import { Avatar, Badge, Card } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { Reimbursement } from "@/types";
import { approvalState, nextStepLabel, STEP_LABEL } from "@/lib/reimbursement-routing";
import { ReimbursementTracker } from "./reimbursement-tracker";

const STATUS_COLOR: Record<string, string> = {
  submitted: "yellow",
  needs_info: "orange",
  approved: "blue",
  rejected: "red",
  paid: "green",
};

interface ReimbursementListProps {
  items: Reimbursement[];
  loading?: boolean;
  onSelect: (item: Reimbursement) => void;
  showApprovalHints?: boolean;
  /** Show Sent, Approved, Paid on each row. */
  showTracker?: boolean;
}

/** "Treasurer: Jane Doe" chips for approvals on record. */
export function ApprovalChips({ r }: { r: Reimbursement }) {
  const state = approvalState(r);
  const names: Record<string, string | null | undefined> = {
    treasurer: r.treasurer_approved_by_name,
    president: r.president_approved_by_name,
  };
  return (
    <>
      {state.required.map((step) => {
        const given = state.given[step].at;
        return (
          <Badge
            key={step}
            label={given ? `${STEP_LABEL[step]} ✓ ${names[step] ?? ""}`.trim() : `${STEP_LABEL[step]} needed`}
            color={given ? "green" : "gray"}
          />
        );
      })}
    </>
  );
}

export function ReimbursementList({
  items, loading, onSelect, showApprovalHints, showTracker,
}: ReimbursementListProps) {
  if (loading) {
    return <Card className="h-48 animate-pulse bg-surface-2 border-0">&nbsp;</Card>;
  }

  if (items.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2">
      {items.map((r) => {
        const next = nextStepLabel(r);
        const showSteps = r.status === "submitted" || r.status === "approved" || r.status === "paid";
        return (
          <Card
            key={r.id}
            padding="sm"
            className="cursor-pointer hover:border-greek-300 transition-colors"
            onClick={() => onSelect(r)}
          >
            <div className="flex items-start gap-3">
              <Avatar name={r.submitted_by_name ?? "?"} size="sm" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="font-semibold text-sm">{r.description}</p>
                  <Badge label={r.status.replace("_", " ")} color={(STATUS_COLOR[r.status] ?? "gray") as "green"} />
                  {showApprovalHints && next && <Badge label={next} color="orange" />}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {r.submitted_by_name ?? "Member"} · {r.category} · {formatDate(r.created_at)}
                  {r.budget_line ? ` · Budget: ${r.budget_line.category}${r.budget_line.budget_label ? ` (${r.budget_line.budget_label})` : ""}` : ""}
                </p>
                {showSteps && (r.treasurer_approved_at || r.president_approved_at || r.status === "submitted") && (
                  <div className="flex gap-1.5 flex-wrap mt-1">
                    <ApprovalChips r={r} />
                  </div>
                )}
                {showTracker && <ReimbursementTracker r={r} compact />}
              </div>
              <p className="text-sm font-bold text-foreground flex-shrink-0">{formatCurrency(Number(r.amount))}</p>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
