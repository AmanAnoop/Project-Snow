import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Section } from "@/components/ui";

export interface AttentionItem {
  /** Stable key. */
  id: string;
  /** What is wrong, with the number in it: "2 tasks are past due". */
  title: string;
  /** One line of context. */
  detail?: string;
  href: string;
  /** What clicking does: "Open tasks". */
  action: string;
  tone: "urgent" | "normal";
}

/**
 * The short list of things that need an officer's decision, each with the one
 * place to deal with it. Renders nothing when the list is empty.
 */
export function NeedsAttention({ items }: { items: AttentionItem[] }) {
  if (items.length === 0) return null;

  return (
    <Section title="Needs attention" count={items.length}>
      <ul className="m-0 list-none p-0">
        {items.map((item) => (
          <li key={item.id}>
            <Link
              href={item.href}
              className="flex min-h-12 items-center gap-3 border-b border-border py-2 text-sm no-underline transition-colors duration-fast hover:bg-bg-subtle"
            >
              <span
                aria-hidden
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: item.tone === "urgent" ? "var(--color-error)" : "var(--color-warning)" }}
              />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-foreground">{item.title}</span>
                {item.detail && <span className="block text-xs text-muted">{item.detail}</span>}
              </span>
              <span className="hidden shrink-0 text-xs font-medium text-muted sm:inline">{item.action}</span>
              <ChevronRight size={14} aria-hidden className="shrink-0 text-tertiary" />
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
