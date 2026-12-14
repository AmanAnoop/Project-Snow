import Image from "next/image";
import Link from "next/link";
import { Check } from "lucide-react";
import { Button } from "@/components/ui";

/**
 * The public home page for logged-out visitors. Screenshots are of the real
 * product with the demo chapter's made-up members.
 */

const REPLACES = [
  {
    old: "The group chat",
    now: "Messages and announcements",
    detail: "Chapter-wide posts, group chats and direct messages, with read counts on what matters.",
  },
  {
    old: "The payment app",
    now: "Dues",
    detail: "Charge everyone at once, take cards, log cash, and see who still owes without asking.",
  },
  {
    old: "The spreadsheet",
    now: "Roster",
    detail: "Every member, their role, their balance and their attendance, always current.",
  },
  {
    old: "The paper sign-in",
    now: "Events and check-in",
    detail: "RSVPs, a ticket on each phone, and a door list that fills itself in.",
  },
];

const STEPS = [
  { title: "Start your chapter", detail: "Name it, pick your school and colors. It takes a few minutes." },
  { title: "Send one link", detail: "Members tap the invite link, sign up and land on your roster." },
  { title: "Run the semester", detail: "Post dues, plan events and message everyone from one place." },
];

const FAQ = [
  {
    q: "Do members need to install an app?",
    a: "No. TouseOS runs in the browser on any phone or laptop. Members open the link and sign in.",
  },
  {
    q: "How do members join?",
    a: "An officer shares the chapter's invite link or code. Members sign up with Google or email and are added to the roster.",
  },
  {
    q: "Where does dues money go?",
    a: "Card payments are processed by Stripe and paid out to the chapter's own Stripe account. Cash and checks can be logged by hand so the balance stays right.",
  },
  {
    q: "Can we bring our current roster?",
    a: "Yes. Import a CSV, paste a list of emails, or just share the invite link.",
  },
  {
    q: "Can we get our data out?",
    a: "Yes. The roster, payments and attendance each export to CSV.",
  },
];

/** What every chapter gets today. Plans do not gate features yet. */
const INCLUDED = [
  "Roster, roles and invite link",
  "Dues, card payments and reminders",
  "Events, RSVPs and check-in",
  "Messages and announcements",
  "Budget and reimbursements",
  "Recruitment and new member tools",
];

function Brand() {
  return (
    <Link href="/" className="inline-flex items-center gap-2.5 text-foreground no-underline">
      <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-control bg-ink text-sm font-semibold text-ink-foreground">
        T
      </span>
      <span className="text-[15px] font-semibold tracking-tight">TouseOS</span>
    </Link>
  );
}

const wrap = "mx-auto w-full max-w-[1120px] px-5 sm:px-8";
const eyebrow = "m-0 text-[13px] font-medium text-muted";
const h2 = "m-0 mt-2 max-w-[22ch] text-[30px] font-semibold leading-[1.1] tracking-tight text-foreground sm:text-[38px]";

export function Landing() {
  return (
    <div className="min-h-dvh bg-bg text-foreground">
      <header className="sticky top-0 z-20 border-b border-border bg-bg/90 backdrop-blur">
        <div className={`${wrap} flex h-14 items-center justify-between`}>
          <Brand />
          <nav aria-label="Main" className="flex items-center gap-1 sm:gap-2">
            <a href="#pricing" className="hidden min-h-9 items-center px-3 text-[13px] font-medium text-muted no-underline hover:text-foreground sm:inline-flex">
              Pricing
            </a>
            <a href="#faq" className="hidden min-h-9 items-center px-3 text-[13px] font-medium text-muted no-underline hover:text-foreground sm:inline-flex">
              Questions
            </a>
            <Link href="/login" className="inline-flex min-h-9 items-center px-3 text-[13px] font-medium text-muted no-underline hover:text-foreground">
              Sign in
            </Link>
            <Button asChild size="sm">
              <Link href="/signup">Get started</Link>
            </Button>
          </nav>
        </div>
      </header>

      <main>
        <section className={`${wrap} pb-16 pt-14 sm:pt-20`}>
          <div className="landing-in max-w-[640px]">
            <p className={eyebrow}>For fraternities and sororities</p>
            <h1 className="m-0 mt-3 text-[44px] font-semibold leading-[1.02] tracking-tight text-foreground sm:text-[64px]">
              Run your chapter in one place.
            </h1>
            <p className="m-0 mt-5 max-w-[52ch] text-[17px] leading-relaxed text-muted">
              Dues, roster, events and messages, without the group chat, the payment app and the spreadsheet that never matches.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Button asChild size="lg">
                <Link href="/signup">Start your chapter</Link>
              </Button>
              <Link href="/onboarding" className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-foreground underline underline-offset-4">
                I have an invite code
              </Link>
            </div>
          </div>

          <div className="landing-in landing-in-2 relative mt-14">
            <div className="overflow-hidden rounded-lg border border-border bg-bg-raised shadow-[var(--shadow-lg)]">
              <Image
                src="/marketing/dashboard.png"
                alt="The officer home screen: dues collected, who still owes, and upcoming events."
                width={1360}
                height={850}
                priority
                sizes="(min-width: 1120px) 1056px, 100vw"
                className="block h-auto w-full"
              />
            </div>
            <div className="absolute -bottom-10 right-4 hidden w-[230px] overflow-hidden rounded-[28px] border-[6px] border-ink bg-bg-raised shadow-[var(--shadow-lg)] md:block lg:right-10">
              <Image
                src="/marketing/dues-phone.png"
                alt="The dues screen on a phone."
                width={390}
                height={780}
                sizes="230px"
                className="block h-auto w-full"
              />
            </div>
          </div>
        </section>

        <section aria-labelledby="replaces-title" className="border-t border-border bg-bg-subtle py-16 sm:py-24">
          <div className={wrap}>
            <p className={eyebrow}>What it replaces</p>
            <h2 id="replaces-title" className={h2}>
              Four tools your chapter already juggles.
            </h2>
            <ul className="m-0 mt-10 grid list-none gap-x-10 p-0 sm:grid-cols-2">
              {REPLACES.map((item) => (
                <li key={item.now} className="border-t border-border py-6">
                  <p className="m-0 text-[13px] text-tertiary line-through decoration-1">{item.old}</p>
                  <p className="m-0 mt-1 text-xl font-semibold tracking-tight text-foreground">{item.now}</p>
                  <p className="m-0 mt-2 max-w-[46ch] text-[15px] leading-relaxed text-muted">{item.detail}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="how-title" className="py-16 sm:py-24">
          <div className={`${wrap} grid items-center gap-12 lg:grid-cols-[1fr_300px]`}>
            <div>
              <p className={eyebrow}>How it works</p>
              <h2 id="how-title" className={h2}>
                Set up tonight. Use it at the next chapter meeting.
              </h2>
              <ol className="m-0 mt-10 list-none p-0">
                {STEPS.map((step, i) => (
                  <li key={step.title} className="flex gap-5 border-t border-border py-5">
                    <span className="w-6 shrink-0 font-mono text-[13px] tabular-nums text-tertiary">{String(i + 1).padStart(2, "0")}</span>
                    <span>
                      <span className="block text-[17px] font-semibold tracking-tight text-foreground">{step.title}</span>
                      <span className="mt-1 block max-w-[48ch] text-[15px] leading-relaxed text-muted">{step.detail}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
            <div className="mx-auto w-[260px] overflow-hidden rounded-[28px] border-[6px] border-ink bg-bg-raised lg:w-full">
              <Image src="/marketing/events-phone.png" alt="The events list on a phone." width={390} height={780} sizes="300px" className="block h-auto w-full" />
            </div>
          </div>
        </section>

        <section id="pricing" aria-labelledby="pricing-title" className="scroll-mt-14 border-t border-border bg-bg-subtle py-16 sm:py-24">
          <div className={wrap}>
            <p className={eyebrow}>Pricing</p>
            <h2 id="pricing-title" className={h2}>
              Free to start. No charge per member.
            </h2>
            <div className="mt-10 grid gap-8 rounded-lg border border-border bg-bg p-6 sm:p-8 md:grid-cols-[260px_1fr]">
              <div>
                <p className="m-0 text-sm font-medium text-foreground">Every chapter</p>
                <p className="m-0 mt-3 text-[40px] font-semibold leading-none tracking-tight text-foreground">Free</p>
                <p className="m-0 mt-3 text-[15px] text-muted">to start, with every feature included.</p>
                <Button asChild className="mt-6">
                  <Link href="/signup">Start your chapter</Link>
                </Button>
              </div>
              <ul className="m-0 grid list-none content-start gap-2.5 p-0 sm:grid-cols-2">
                {INCLUDED.map((point) => (
                  <li key={point} className="flex items-start gap-2.5 text-sm text-foreground">
                    <Check size={16} aria-hidden className="mt-0.5 shrink-0 text-[var(--color-org-text)]" />
                    {point}
                  </li>
                ))}
              </ul>
            </div>
            <p className="m-0 mt-5 max-w-[70ch] text-[13px] leading-relaxed text-muted">
              Card payments carry Stripe&rsquo;s processing fee plus a 0.25% platform fee. Cash and checks are free to log.
            </p>
          </div>
        </section>

        <section id="faq" aria-labelledby="faq-title" className="scroll-mt-14 py-16 sm:py-24">
          <div className={`${wrap} grid gap-10 lg:grid-cols-[320px_1fr]`}>
            <div>
              <p className={eyebrow}>Questions</p>
              <h2 id="faq-title" className={h2}>
                Before you ask.
              </h2>
            </div>
            <div>
              {FAQ.map((item) => (
                <details key={item.q} className="landing-faq border-t border-border last:border-b">
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-[17px] font-medium tracking-tight text-foreground">
                    {item.q}
                    <span aria-hidden className="landing-faq-mark text-xl leading-none text-tertiary">
                      +
                    </span>
                  </summary>
                  <p className="m-0 max-w-[62ch] pb-5 text-[15px] leading-relaxed text-muted">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="border-t border-border bg-ink py-16 text-ink-foreground sm:py-20">
          <div className={`${wrap} flex flex-wrap items-end justify-between gap-6`}>
            <h2 className="m-0 max-w-[18ch] text-[34px] font-semibold leading-[1.05] tracking-tight sm:text-[44px]">Get your chapter set up tonight.</h2>
            <Link
              href="/signup"
              className="inline-flex min-h-12 items-center rounded-control bg-ink-foreground px-6 text-[15px] font-medium text-ink no-underline transition-transform duration-fast active:scale-[0.97]"
            >
              Start your chapter
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className={`${wrap} flex flex-wrap items-center justify-between gap-4 py-8 text-[13px] text-muted`}>
          <Brand />
          <nav aria-label="Footer" className="flex items-center gap-5">
            <Link href="/login" className="text-inherit no-underline hover:text-foreground">
              Sign in
            </Link>
            <Link href="/terms" className="text-inherit no-underline hover:text-foreground">
              Terms
            </Link>
            <Link href="/privacy" className="text-inherit no-underline hover:text-foreground">
              Privacy
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
