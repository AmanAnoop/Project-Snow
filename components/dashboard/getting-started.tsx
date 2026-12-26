import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { ProgressBar, Section } from "@/components/ui";
import type { SetupStep } from "@/lib/dashboard-data";

/** Setup steps still to do. Disappears once every step is done. */
export function GettingStarted({ steps }: { steps: SetupStep[] }) {
  const incomplete = steps.filter((s) => !s.done);
  if (incomplete.length === 0) return null;
  const doneCount = steps.length - incomplete.length;

  return (
    <Section title="Finish setting up" action={<span className="text-xs text-muted">{doneCount} of {steps.length} done</span>}>
      <ProgressBar value={doneCount} max={steps.length} ariaLabel="Setup steps done" className="mt-3" />
      <ul className="m-0 mt-1 list-none p-0">
        {incomplete.map((step) => (
          <li key={step.id}>
            <Link
              href={step.href}
              className="flex min-h-12 items-center gap-3 border-b border-border py-2 text-sm no-underline transition-colors duration-fast hover:bg-bg-subtle"
            >
              <span aria-hidden className="h-4 w-4 shrink-0 rounded-full border border-border-strong" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-foreground">{step.label}</span>
                <span className="block text-xs text-muted">{step.description}</span>
              </span>
              <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
