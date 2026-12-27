import Link from "next/link";
import { Avatar, Badge } from "@/components/ui";

interface EntryShellProps {
  /** Large line on the side panel. */
  headline: string;
  /** One sentence under it. */
  lead: string;
  title: string;
  subtitle: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

/** Made-up rows that show what the product looks like inside. */
const PREVIEW = [
  { name: "Jake Morrison", status: "Overdue", owed: "$600" },
  { name: "Hunter Ross", status: "Due", owed: "$350" },
  { name: "Owen Foster", status: "Due", owed: "$350" },
] as const;

function Brand() {
  return (
    <Link href="/" className="ds-tap inline-flex items-center gap-2.5 text-foreground no-underline">
      <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-control bg-ink text-sm font-semibold text-ink-foreground">
        T
      </span>
      <span className="text-[15px] font-semibold tracking-tight">TouseOS</span>
    </Link>
  );
}

/** The frame around sign-in, sign-up, password reset and onboarding. */
export function EntryShell({ headline, lead, title, subtitle, footer, children }: EntryShellProps) {
  return (
    <div className="grid min-h-dvh bg-bg lg:grid-cols-[minmax(380px,42%)_1fr]">
      <aside className="hidden flex-col justify-between border-r border-border bg-bg-subtle p-12 lg:flex">
        <Brand />

        <div>
          <h1 className="m-0 max-w-[14ch] text-[40px] font-semibold leading-[1.05] tracking-tight text-foreground">{headline}</h1>
          <p className="m-0 mt-4 max-w-[38ch] text-[15px] leading-relaxed text-muted">{lead}</p>

          <div aria-hidden className="mt-10 max-w-sm rounded-lg border border-border bg-bg p-5">
            <div className="flex items-baseline justify-between">
              <span className="text-xs font-medium text-muted">Collected</span>
              <span className="text-xs text-muted">65% of $8,400</span>
            </div>
            <p className="m-0 mt-1 text-[26px] font-semibold leading-8 tracking-tight tabular-nums text-foreground">$5,450</p>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-bg-subtle">
              <div className="h-full w-[65%] rounded-full bg-primary" />
            </div>
            <p className="m-0 mt-5 border-b border-border pb-2 text-xs font-medium text-muted">Still owes</p>
            {PREVIEW.map((row) => (
              <div key={row.name} className="flex min-h-10 items-center gap-2.5 border-b border-border text-[13px] last:border-b-0">
                <Avatar name={row.name} size="xs" />
                <span className="min-w-0 flex-1 truncate text-foreground">{row.name}</span>
                <Badge label={row.status} color={row.status === "Overdue" ? "red" : "yellow"} />
                <span className="w-12 text-right font-mono text-xs tabular-nums text-foreground">{row.owed}</span>
              </div>
            ))}
          </div>
        </div>

        <p className="m-0 text-xs text-tertiary">Roster, dues, events and messages for your chapter, in one place.</p>
      </aside>

      <main className="flex flex-col px-5 py-8 sm:px-8 lg:justify-center lg:py-12">
        <div className="mb-10 lg:hidden">
          <Brand />
        </div>

        <div className="mx-auto w-full max-w-[400px]">
          <header className="mb-6">
            <h2 className="m-0 text-[26px] font-semibold leading-8 tracking-tight text-foreground">{title}</h2>
            <p className="m-0 mt-1.5 text-sm text-muted">{subtitle}</p>
          </header>
          <div className="flex flex-col">{children}</div>
          {footer ? <footer className="mt-6 border-t border-border pt-5 text-sm text-muted">{footer}</footer> : null}

          <p className="m-0 mt-8 text-xs text-tertiary">
            <Link href="/terms" className="text-inherit underline-offset-4 hover:underline">
              Terms
            </Link>
            <span aria-hidden> · </span>
            <Link href="/privacy" className="text-inherit underline-offset-4 hover:underline">
              Privacy
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}
