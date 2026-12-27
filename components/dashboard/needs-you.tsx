"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { PeoplePicker, type PickerPerson } from "@/components/ui/people-picker";
import { QuickSheet } from "@/components/ui/quick-sheet";
import { LocalTime } from "@/components/ui/local-time";
import type { NeedsYouCard } from "@/lib/dashboard-needs-you";
import { STEP_LABEL } from "@/lib/reimbursement-routing";
import { formatCurrency } from "@/lib/utils";

interface NeedsYouProps {
  orgId: string;
  cards: NeedsYouCard[];
  /** Members who can be given a task. */
  people: PickerPerson[];
  nextEvent: { id: string; title: string; startsAt: string } | null;
  timeZone: string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

async function answer(res: Response, fallback: string): Promise<string | undefined> {
  if (res.ok) return undefined;
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error || fallback;
}

/** What needs this officer, most urgent first. Each card is finished here. */
export function NeedsYou({ orgId, cards, people, nextEvent, timeZone }: NeedsYouProps) {
  const router = useRouter();
  const [done, setDone] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; warn: boolean } | null>(null);
  const shown = cards.filter((card) => !done.has(card.id));

  function finished(id: string) {
    setDone((prev) => new Set(prev).add(id));
    setOpen(null);
    router.refresh();
  }

  return (
    <section aria-labelledby="needs-you-title" className="flex flex-col gap-2">
      <h2 id="needs-you-title" className="text-base font-semibold text-foreground">
        {shown.length === 0 ? "Nothing needs you right now" : `${plural(shown.length, "thing needs", "things need")} you`}
      </h2>
      {notice && <p role="status" className={`text-[13px] ${notice.warn ? "text-warning" : "text-muted"}`}>{notice.text}</p>}
      {shown.length > 0 && (
        <ol className="m-0 list-none border-t border-border p-0">
          {shown.map((card, index) => {
            const headlineId = `needs-you-${card.id}`;
            return (
              <li key={card.id} className="flex flex-col gap-3 border-b border-border py-3 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {card.kind === "approve_reimbursement" && <Avatar name={card.who} size="sm" />}
                  <div className="min-w-0">
                    <p id={headlineId} className="text-sm font-medium text-foreground">{headline(card)}</p>
                    <p className="mt-0.5 text-[13px] text-muted">{detail(card, timeZone)}</p>
                  </div>
                </div>
                <CardAction
                  card={card}
                  orgId={orgId}
                  people={people}
                  main={index === 0}
                  describedBy={headlineId}
                  open={open === card.id}
                  onOpen={() => setOpen(card.id)}
                  onClose={() => setOpen(null)}
                  onDone={() => finished(card.id)}
                  onUnsure={(message) => {
                    setNotice({ text: message, warn: true });
                    finished(card.id);
                  }}
                  onSent={(message) => {
                    setNotice({ text: message, warn: false });
                    finished(card.id);
                  }}
                  onPartlySent={(message) => {
                    setNotice({ text: message, warn: true });
                    setOpen(null);
                    router.refresh();
                  }}
                />
              </li>
            );
          })}
        </ol>
      )}
      {nextEvent && (
        <p className="pt-1 text-[13px] text-muted">
          Next: <Link href={`/events/${nextEvent.id}`} className="font-medium text-foreground">{nextEvent.title}</Link>, <LocalTime iso={nextEvent.startsAt} timeZone={timeZone} />
        </p>
      )}
    </section>
  );
}

function headline(card: NeedsYouCard): string {
  switch (card.kind) {
    case "approve_reimbursement":
      return `${card.who} asked to be paid back ${formatCurrency(card.amount)}`;
    case "remind_overdue":
      return `${plural(card.people, "member is", "members are")} late on dues`;
    case "assign_task":
      return card.overdue ? `"${card.title}" is past due and nobody has it` : `"${card.title}" is due soon and nobody has it`;
    case "risk_hold":
      return `${card.title} is held until risk approval`;
    case "finish_draft":
      return `${card.title} is still a draft`;
    case "forms":
      return `${plural(card.people, "member has", "members have")} forms to finish`;
  }
}

function detail(card: NeedsYouCard, timeZone: string): React.ReactNode {
  switch (card.kind) {
    case "approve_reimbursement":
      return `For ${card.what}. ${STEP_LABEL[card.step]} approval${card.waitingDays > 0 ? `, waiting ${plural(card.waitingDays, "day", "days")}` : ""}.`;
    case "remind_overdue":
      return `${formatCurrency(card.amount)} is past due.`;
    case "assign_task":
      return card.dueDate ? <>Due <LocalTime iso={card.dueDate} style="day" timeZone={timeZone} /></> : "No due date.";
    case "risk_hold":
    case "finish_draft":
      return <>Starts <LocalTime iso={card.startsAt} timeZone={timeZone} /></>;
    case "forms":
      return "See who still has forms open.";
  }
}

interface ActionProps {
  card: NeedsYouCard;
  orgId: string;
  people: PickerPerson[];
  /** The most urgent card gets the one main button; the rest are quieter. */
  main: boolean;
  /** The card's sentence, so "Approve" says what it approves. */
  describedBy: string;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onDone: () => void;
  /** The outcome isn't known; say this and don't offer the same send again. */
  onUnsure: (message: string) => void;
  /** Everyone got it. Says what the server said. */
  onSent: (message: string) => void;
  /** Some people weren't reached, so the card stays. */
  onPartlySent: (message: string) => void;
}

function CardAction(props: ActionProps) {
  const { card, orgId, people, main, describedBy, open, onOpen, onClose, onDone } = props;
  const variant = main ? "primary" : "secondary";
  switch (card.kind) {
    case "approve_reimbursement":
      return (
        <>
          <Button size="lg" variant={main ? "accent" : "secondary"} aria-describedby={describedBy} onClick={onOpen} className="shrink-0">Approve</Button>
          <QuickSheet<Record<string, never>>
            open={open}
            onClose={onClose}
            title="Approve reimbursement"
            initial={{}}
            submitLabel={`Approve ${formatCurrency(card.amount)}`}
            steps={[
              {
                id: "review",
                question: `Approve ${formatCurrency(card.amount)} for ${card.who}?`,
                help: `For ${card.what}. This records your ${STEP_LABEL[card.step].toLowerCase()} approval. It doesn't send any money.`,
                content: () => null,
              },
            ]}
            onSubmit={async () => {
              const res = await fetch("/api/reimbursements", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: card.reimbursementId, action: "approve", step: card.step }),
              });
              const problem = await answer(res, "The approval wasn't saved. Try again.");
              if (!problem) onDone();
              return problem;
            }}
          />
        </>
      );
    case "remind_overdue":
      return <RemindAction {...props} card={card} />;
    case "assign_task":
      return <AssignAction {...props} card={card} />;
    case "risk_hold":
      return <Button asChild size="lg" variant={variant} className="shrink-0"><Link href={`/events/${card.eventId}`} aria-describedby={describedBy}>Review</Link></Button>;
    case "finish_draft":
      return <Button asChild size="lg" variant={variant} className="shrink-0"><Link href={`/events/${card.eventId}`} aria-describedby={describedBy}>Finish it</Link></Button>;
    case "forms":
      return <Button asChild size="lg" variant={variant} className="shrink-0"><Link href="/forms" aria-describedby={describedBy}>See who</Link></Button>;
  }
}

const UNSURE_REMINDER = "We couldn't confirm the reminder went out. Check Dues before sending it again.";

function RemindAction({ orgId, main, describedBy, open, onOpen, onClose, onUnsure, onSent, onPartlySent }: ActionProps & { card: Extract<NeedsYouCard, { kind: "remind_overdue" }> }) {
  const [partlySent, setPartlySent] = useState(false);
  // The exact number comes from the server first, and the send must match it.
  const [count, setCount] = useState<number | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);

  async function check() {
    setCount(null);
    setCheckError(null);
    try {
      const res = await fetch("/api/payments/remind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId, preview: true, audience: "overdue_only", sendVia: "both" }),
      });
      const data = (await res.json().catch(() => null)) as { people?: number; error?: string } | null;
      if (!res.ok || typeof data?.people !== "number") {
        setCheckError(data?.error || "Couldn't check who this goes to. Try again.");
        return;
      }
      setCount(data.people);
    } catch {
      setCheckError("Couldn't check who this goes to. Try again.");
    }
  }

  // Sending again would remind the people it already reached a second time.
  if (partlySent) {
    return <Button asChild size="lg" variant={main ? "primary" : "secondary"} className="shrink-0"><Link href="/payments" aria-describedby={describedBy}>Open Dues</Link></Button>;
  }

  return (
    <>
      <Button size="lg" variant={main ? "primary" : "secondary"} aria-describedby={describedBy} className="shrink-0" onClick={() => { onOpen(); void check(); }}>Remind</Button>
      <QuickSheet<Record<string, never>>
        open={open}
        onClose={onClose}
        title="Dues reminder"
        initial={{}}
        submitLabel={count === null ? (checkError ? "Check again" : "Send reminder") : `Send to ${plural(count, "member", "members")}`}
        steps={[
          {
            id: "review",
            question: count === null ? "Checking who's late…" : `Remind ${plural(count, "member", "members")} who ${count === 1 ? "is" : "are"} late?`,
            help: checkError ?? "They get a reminder in the app and by email with what they owe and when it was due. No texts.",
            content: () => null,
            check: () => {
              if (count === 0) return "Nobody is late now.";
              if (count !== null) return undefined;
              // The button checks again after a failed check, so there is one next step.
              if (checkError) {
                void check();
                return "Checking again…";
              }
              return "Still checking who this goes to.";
            },
          },
        ]}
        onSubmit={async () => {
          let res: Response;
          try {
            res = await fetch("/api/payments/remind", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ orgId, audience: "overdue_only", sendVia: "both", expectedCount: count }),
            });
          } catch {
            // It may have gone out. Don't offer the same send again from here.
            onUnsure(UNSURE_REMINDER);
            return undefined;
          }
          if (res.status >= 500) {
            onUnsure(UNSURE_REMINDER);
            return undefined;
          }
          if (res.status === 409) {
            const data = (await res.json().catch(() => null)) as { people?: number; error?: string } | null;
            if (typeof data?.people === "number") setCount(data.people);
            return data?.error || "The number of people changed. Check and send again.";
          }
          const problem = await answer(res, "The reminder wasn't sent. Try again.");
          if (problem) return problem;
          // A 200 only means the server tried. What it says decides.
          const sent = (await res.json().catch(() => null)) as { reminded?: number; notReached?: number; message?: string } | null;
          if (typeof sent?.reminded !== "number" || typeof sent.notReached !== "number") {
            onUnsure(UNSURE_REMINDER);
            return undefined;
          }
          const message = sent.message || `Reminded ${plural(sent.reminded, "member", "members")}.`;
          if (sent.reminded === 0) return message;
          if (sent.notReached > 0) {
            setPartlySent(true);
            onPartlySent(message);
          } else {
            onSent(message);
          }
          return undefined;
        }}
      />
    </>
  );
}

function AssignAction({ card, people, main, describedBy, open, onOpen, onClose, onDone }: ActionProps & { card: Extract<NeedsYouCard, { kind: "assign_task" }> }) {
  const byId = new Map(people.map((p) => [p.id, p]));
  return (
    <>
      <Button size="lg" variant={main ? "primary" : "secondary"} aria-describedby={describedBy} className="shrink-0" onClick={onOpen}>Assign</Button>
      <QuickSheet<{ who: string[] }>
        open={open}
        onClose={onClose}
        title="Assign task"
        initial={{ who: [] }}
        submitLabel="Assign"
        steps={[
          {
            id: "who",
            question: "Who should do this?",
            help: card.title,
            content: ({ values, set }) => (
              <PeoplePicker single label="Who should do this?" people={people} value={values.who} onChange={(who) => set({ who })} />
            ),
            check: (values) => (values.who.length === 1 ? undefined : "Pick one person."),
          },
          {
            id: "review",
            question: "Give them this task?",
            content: ({ values }) => (
              <p className="text-sm text-foreground">
                {byId.get(values.who[0])?.name ?? "They"} will see &ldquo;{card.title}&rdquo; in their to-dos. No text is sent.
              </p>
            ),
          },
        ]}
        onSubmit={async (values) => {
          const res = await fetch("/api/tasks", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            // A named person replaces any position, so the task stays with them.
            body: JSON.stringify({ id: card.taskId, assigneeMemberIds: values.who, assignedPosition: null }),
          });
          const problem = await answer(res, "The task wasn't assigned. Try again.");
          if (!problem) onDone();
          return problem;
        }}
      />
    </>
  );
}
