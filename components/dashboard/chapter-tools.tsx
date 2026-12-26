import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { ChapterTool } from "@/lib/dashboard-tools";

/** Finished features that were hard to find, each two taps from Home. */
export function ChapterTools({ tools }: { tools: ChapterTool[] }) {
  if (tools.length === 0) return null;
  return (
    <section aria-labelledby="chapter-tools-title" className="flex flex-col gap-2">
      <h2 id="chapter-tools-title" className="text-base font-semibold text-foreground">Chapter tools</h2>
      <ul className="m-0 grid list-none grid-cols-1 border-t border-border p-0 sm:grid-cols-2 sm:gap-x-6">
        {tools.map((tool) => (
          <li key={tool.id}>
            <Link href={tool.href} className="flex min-h-11 items-center gap-3 border-b border-border py-2 no-underline transition-colors duration-fast hover:bg-bg-subtle">
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-foreground">{tool.label}</span>
                <span className="block text-xs text-muted">{tool.detail}</span>
              </span>
              <ChevronRight size={16} aria-hidden className="shrink-0 text-tertiary" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
