"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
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
  const shown = cards.filter((card) => !done.has(card.id));

  function finished(id: string) {
    setDone((prev) => new Set(prev).add(id));
    setOpen(null);
    router.refresh();
  }

  return (
    <section aria-labelledby="needs-you-title" className="flex flex-col gap-3">
      <h2 id="needs-you-title" className="text-base font-semibold text-foreground">
        {shown.length === 0 ? "Nothing needs you right now" : `${plural(shown.length, "thing needs", "things need")} you`}
      </h2>
      {shown.length > 0 && (
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {shown.map((card) => (
            <li key={card.id} className="flex flex-col gap-3 rounded-card border border-border bg-bg-raised p-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground">{headline(card)}</p>
                <p className="mt-0.5 text-[13px] text-muted">{detail(card, timeZone)}</p>
              </div>
              <CardAction card={card} orgId={orgId} people={people} open={open === card.id} onOpen={() => setOpen(card.id)} onClose={() => setOpen(null)} onDone={() => finished(card.id)} />
            </li>
          ))}
        </ol>
      )}
      {nextEvent && (
        <p className="text-[13px] text-muted">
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
      return `${card.title} is waiting for your risk approval`;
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
      return card.dueDate ? <>Due <LocalTime iso={card.dueDate} timeZone={timeZone} /></> : "No due date.";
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
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onDone: () => void;
}

function CardAction({ card, orgId, people, open, onOpen, onClose, onDone }: ActionProps) {
  switch (card.kind) {
    case "approve_reimbursement":
      return (
        <>
          <Button size="lg" onClick={onOpen} className="shrink-0">Approve</Button>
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
      return <RemindAction card={card} orgId={orgId} open={open} onOpen={onOpen} onClose={onClose} onDone={onDone} />;
    case "assign_task":
      return <AssignAction card={card} orgId={orgId} people={people} open={open} onOpen={onOpen} onClose={onClose} onDone={onDone} />;
    case "risk_hold":
      return <Button asChild size="lg" className="shrink-0"><Link href={`/events/${card.eventId}`}>Review</Link></Button>;
    case "finish_draft":
      return <Button asChild size="lg" variant="secondary" className="shrink-0"><Link href={`/events/${card.eventId}`}>Finish it</Link></Button>;
    case "forms":
      return <Button asChild size="lg" variant="secondary" className="shrink-0"><Link href="/forms">See who</Link></Button>;
  }
}

function RemindAction({ orgId, open, onOpen, onClose, onDone }: Omit<ActionProps, "people" | "card"> & { card: Extract<NeedsYouCard, { kind: "remind_overdue" }> }) {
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

  return (
    <>
      <Button size="lg" className="shrink-0" onClick={() => { onOpen(); void check(); }}>Remind</Button>
      <QuickSheet<Record<string, never>>
        open={open}
        onClose={onClose}
        title="Dues reminder"
        initial={{}}
        submitLabel={count === null ? "Send reminder" : `Send to ${plural(count, "member", "members")}`}
        steps={[
          {
            id: "review",
            question: count === null ? "Checking who's late…" : `Remind ${plural(count, "member", "members")} who ${count === 1 ? "is" : "are"} late?`,
            help: checkError ?? "They get a reminder in the app and by email with what they owe and when it was due. No texts.",
            content: () => null,
            check: () => (count === null ? checkError ?? "Still checking who this goes to." : count === 0 ? "Nobody is late now." : undefined),
          },
        ]}
        onSubmit={async () => {
          const res = await fetch("/api/payments/remind", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ orgId, audience: "overdue_only", sendVia: "both", expectedCount: count }),
          });
          if (res.status === 409) {
            const data = (await res.json().catch(() => null)) as { people?: number; error?: string } | null;
            if (typeof data?.people === "number") setCount(data.people);
            return data?.error || "The number of people changed. Check and send again.";
          }
          const problem = await answer(res, "The reminder wasn't sent. Try again.");
          if (!problem) onDone();
          return problem;
        }}
      />
    </>
  );
}

function AssignAction({ card, people, open, onOpen, onClose, onDone }: Omit<ActionProps, "card"> & { card: Extract<NeedsYouCard, { kind: "assign_task" }> }) {
  const byId = new Map(people.map((p) => [p.id, p]));
  return (
    <>
      <Button size="lg" className="shrink-0" onClick={onOpen}>Assign</Button>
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
            body: JSON.stringify({ id: card.taskId, assigneeMemberIds: values.who }),
          });
          const problem = await answer(res, "The task wasn't assigned. Try again.");
          if (!problem) onDone();
          return problem;
        }}
      />
    </>
  );
}
