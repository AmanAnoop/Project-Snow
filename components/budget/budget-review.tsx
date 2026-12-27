"use client";

import { Button } from "@/components/ui";
import type { KeptLine } from "@/lib/budget-sync";
import { formatCurrency } from "@/lib/utils";

/** Amounts the sync left as they are, because nothing shows they are its own. An officer decides line by line. */
export function BudgetReview({ kept, canEdit, onUse }: { kept: KeptLine[]; canEdit: boolean; onUse: (line: KeptLine) => void }) {
  if (kept.length === 0) return null;
  return (
    <section aria-label="Amounts to review" className="space-y-1 border-b border-border pb-3">
      <h2 className="text-sm font-semibold">{kept.length === 1 ? "1 amount" : `${kept.length} amounts`} to review</h2>
      <p className="text-xs text-muted-foreground">The sync left these as they are, because someone may have typed them. Using the other amount lets the sync keep that line from now on.</p>
      <ul className="m-0 list-none divide-y divide-border p-0">
        {kept.map((line) => (
          <li key={line.lineId} className="flex min-h-12 flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span>
              <span className="font-medium">{line.category}</span>{" "}
              <span className="text-muted-foreground">
                {formatCurrency(line.entered)} on the budget, {formatCurrency(line.calculated)} from the records
                {line.lastSynced !== null && `. The activity log says the sync wrote ${formatCurrency(line.lastSynced)}`}
              </span>
            </span>
            {canEdit && <Button size="sm" variant="secondary" onClick={() => onUse(line)} aria-label={`Use ${formatCurrency(line.calculated)} for ${line.category}`}>Use {formatCurrency(line.calculated)}</Button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
