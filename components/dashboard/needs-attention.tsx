import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";

export interface AttentionItem {
  /** Stable key. */
  id: string;
  /** What is wrong, with the number in it: "2 members are overdue on dues". */
  title: string;
  /** One line of context. */
  detail?: string;
  href: string;
  /** What clicking does: "Send reminders". */
  action: string;
  tone: "urgent" | "normal";
}

/**
 * The first thing an officer sees: the short list of things that need a
 * decision today, each with the one place to deal with it. When the list is
 * empty the dashboard says so instead of showing zeros.
 */
export function NeedsAttention({ items }: { items: AttentionItem[] }) {
  if (items.length === 0) {
    return (
      <section aria-label="Needs attention" className="rounded-[10px] border border-border bg-card px-4 py-3.5 sm:px-5">
        <p className="m-0 flex items-center gap-2 text-[15px] font-medium text-foreground">
          <CheckCircle2 size={18} aria-hidden style={{ color: "var(--color-success)" }} />
          Nothing needs you right now
        </p>
        <p className="m-0 mt-1 text-[13px] text-muted">Dues, tasks, forms and reimbursements are all up to date.</p>
      </section>
    );
  }

  return (
    <section aria-labelledby="needs-attention-title" className="overflow-hidden rounded-[10px] border border-border bg-card">
      <h2 id="needs-attention-title" className="m-0 border-b border-border px-4 py-3 text-[13px] font-semibold text-foreground sm:px-5">
        Needs attention
        <span className="ml-2 rounded-full bg-bg-subtle px-2 py-0.5 text-[12px] font-medium text-muted">{items.length}</span>
      </h2>
      <ul className="m-0 list-none p-0">
        {items.map((item) => (
          <li key={item.id} className="border-b border-border last:border-b-0">
            <Link
              href={item.href}
              className="flex min-h-[56px] items-center gap-3 px-4 py-3 no-underline hover:bg-bg-subtle sm:px-5"
            >
              <span
                aria-hidden
                className="h-2 w-2 flex-shrink-0 rounded-full"
                style={{ background: item.tone === "urgent" ? "var(--color-error)" : "var(--color-warning)" }}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium leading-[22px] text-foreground">{item.title}</span>
                {item.detail && <span className="block text-[13px] leading-[18px] text-muted">{item.detail}</span>}
              </span>
              <span className="hidden flex-shrink-0 items-center gap-1 text-[13px] font-medium text-foreground sm:inline-flex">
                {item.action}
                <ArrowRight size={14} aria-hidden />
              </span>
              <ArrowRight size={16} aria-hidden className="flex-shrink-0 text-muted sm:hidden" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
