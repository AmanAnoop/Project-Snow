import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { FirstStep } from "@/lib/dashboard-first-day";

interface FirstDayProps {
  seatTitle: string;
  steps: FirstStep[];
}

/** The first things to do in a new seat. No tour: each line opens the real page. */
export function FirstDay({ seatTitle, steps }: FirstDayProps) {
  if (steps.length === 0) return null;
  return (
    <section aria-labelledby="first-day-title" className="flex flex-col gap-2">
      <h2 id="first-day-title" className="text-base font-semibold text-foreground">New as {seatTitle}? Start here</h2>
      <ol className="m-0 list-none border-t border-border p-0">
        {steps.map((step, index) => (
          <li key={step.id}>
            <Link href={step.href} className="flex min-h-11 items-center gap-3 border-b border-border py-2 text-sm text-foreground no-underline transition-colors duration-fast hover:bg-bg-subtle">
              <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-bg-subtle text-xs font-medium text-muted">{index + 1}</span>
              <span className="min-w-0 flex-1">{step.text}</span>
              <ChevronRight size={16} aria-hidden className="shrink-0 text-tertiary" />
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
