"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/field";
import { PeoplePicker, type PickerPerson } from "@/components/ui/people-picker";
import { QuickChoices, QuickSheet } from "@/components/ui/quick-sheet";
import { useOrg } from "@/hooks/use-org";
import { addDaysToKey, formatInZone, todayInZone } from "@/lib/datetime";

interface SheetProps { open: boolean; onClose: () => void }

/** What an earlier try saved, when it isn't what is on the screen now. */
interface Earlier { title: string; lines: string[]; href: string }
type Sent = { ok: true } | { ok: false; error: string; saved?: Record<string, unknown> };

async function send(url: string, body: object, failure: string): Promise<Sent> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (!res) return { ok: false, error: "Couldn't reach the server. Check your connection and try again." };
  if (res.ok) return { ok: true };
  const answer = (await res.json().catch(() => null)) as { error?: unknown; already?: unknown; saved?: Record<string, unknown> } | null;
  return { ok: false, error: typeof answer?.error === "string" ? answer.error : failure, saved: answer?.already === true ? answer.saved : undefined };
}

/** The first try got through after all, and something was changed since. Shows what is saved, and nothing is made twice. */
function EarlierTry({ what, earlier, onClose }: { what: string; earlier: Earlier | null; onClose: () => void }) {
  const router = useRouter();
  return (
    <ConfirmDialog
      open={earlier !== null}
      onClose={onClose}
      title={`Your first try was saved`}
      description={`Your changes after it were not. This is the ${what} as it is now:`}
      confirmLabel={`Open the ${what}`}
      cancelLabel="Close"
      onConfirm={() => { if (earlier) router.push(earlier.href); }}
    >
      {earlier && (
        <div className="text-sm">
          <p className="font-medium">{earlier.title}</p>
          {earlier.lines.map((line) => <p key={line} className="text-muted">{line}</p>)}
        </div>
      )}
    </ConfirmDialog>
  );
}

/** Reads a list once the sheet is open. `null` while it loads; a failure says so and can be tried again. */
function useList<T>(open: boolean, url: string | null, read: (rows: unknown[]) => T[]) {
  const [list, setList] = useState<{ url: string; rows: T[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!open || !url) return;
    let current = true;
    setFailed(false);
    fetch(url)
      .then(async (res) => { const rows: unknown = await res.json(); if (!res.ok || !Array.isArray(rows)) throw new Error("not a list"); return rows; })
      .then((rows) => { if (current) setList({ url, rows: read(rows) }); }, () => { if (current) setFailed(true); });
    return () => { current = false; };
    // `read` is written inline and never changes what is asked for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, url, turn]);
  return { rows: list && list.url === url ? list.rows : null, failed, again: () => setTurn((n) => n + 1) };
}

function Waiting({ what, failed, again }: { what: string; failed: boolean; again: () => void }) {
  if (!failed) return <p role="status" className="text-sm text-muted">Loading {what}…</p>;
  return <div role="alert" className="flex flex-wrap items-center gap-3 text-sm"><span>Couldn&apos;t load {what}.</span><Button variant="secondary" onClick={again}>Try again</Button></div>;
}

interface TaskDraft { title: string; who: string[]; when: string }
const NEW_TASK: TaskDraft = { title: "", who: [], when: "" };

/** A task in three answers. Only the first is needed. */
export function TaskSheet({ open, onClose }: SheetProps) {
  const { orgId, userId, orgTimeZone } = useOrg();
  const router = useRouter();
  const members = useList(open, orgId ? `/api/members?org_id=${encodeURIComponent(orgId)}&scope=roster` : null, (rows) =>
    (rows as Array<{ id: string; user_id?: string | null; full_name: string; preferred_name?: string | null; profile_photo_url?: string | null }>)
      .map((m): PickerPerson & { me: boolean } => ({ id: m.id, name: m.preferred_name || m.full_name, src: m.profile_photo_url, me: Boolean(userId) && m.user_id === userId })));
  const [earlier, setEarlier] = useState<Earlier | null>(null);
  const today = todayInZone(orgTimeZone);
  const soon = [{ value: today, label: "Today" }, { value: addDaysToKey(today, 1), label: "Tomorrow" }, { value: addDaysToKey(today, 7), label: "In a week" }].map((o) => ({ ...o, detail: formatInZone(o.value, "dateShort") }));

  return (
    <>
    <EarlierTry what="task" earlier={earlier} onClose={() => setEarlier(null)} />
    <QuickSheet<TaskDraft>
      open={open}
      onClose={onClose}
      title="New task"
      initial={NEW_TASK}
      submitLabel="Add task"
      steps={[
        {
          id: "title",
          question: "What needs to get done?",
          content: ({ values, set }) => <Input aria-label="Task" placeholder="Book the DJ" maxLength={200} value={values.title} onChange={(e) => set({ title: e.target.value })} />,
          check: (values) => (values.title.trim() ? undefined : "Say what needs to get done."),
        },
        {
          id: "who",
          question: "Who's doing it?",
          help: "Leave it empty if nobody has it yet. They get a notification.",
          content: ({ values, set }) => (members.rows
            ? <PeoplePicker label="Who's doing it?" people={members.rows} suggested={members.rows.filter((m) => m.me).map((m) => m.id)} value={values.who} onChange={(who) => set({ who })} />
            : <Waiting what="the members" failed={members.failed} again={members.again} />),
        },
        {
          id: "when",
          question: "By when?",
          content: ({ values, set }) => (
            <div className="space-y-4">
              <QuickChoices label="By when?" value={values.when} options={[...soon, { value: "", label: "No date" }]} onChange={(when) => set({ when })} />
              <Input label="Another day" type="date" min={today} value={values.when} onChange={(e) => set({ when: e.target.value })} />
            </div>
          ),
        },
      ]}
      onSubmit={async (values, { clientKey }) => {
        if (!orgId) return "Pick a chapter first.";
        const r = await send("/api/tasks", { orgId, clientKey, title: values.title.trim(), assigneeMemberIds: values.who, dueDate: values.when || null }, "The task wasn't added. Try again.");
        if (!r.ok && r.saved) {
          const { id, title, dueDate, who } = r.saved as { id: string; title: string; dueDate: string | null; who: string[] };
          setEarlier({ title, href: `/tasks?task=${id}`, lines: [who.length ? `For ${who.join(", ")}` : "Nobody has it yet", dueDate ? `By ${formatInZone(dueDate, "dateShort")}` : "No date"] });
          return;
        }
        if (!r.ok) return r.error;
        toast.success("Task added");
        router.push("/tasks");
      }}
    />
    </>
  );
}

interface PollDraft { question: string; options: string[]; eventId: string }
const NEW_POLL: PollDraft = { question: "", options: ["", ""], eventId: "" };
const MOST_OPTIONS = 6;

/** A poll in three answers. It lives inside an event, where people vote. */
export function PollSheet({ open, onClose }: SheetProps) {
  const { orgId, orgTimeZone } = useOrg();
  const router = useRouter();
  const events = useList(open, orgId ? `/api/events?org_id=${encodeURIComponent(orgId)}` : null, (rows) =>
    (rows as Array<{ id: string; title: string; starts_at: string; ends_at?: string | null; status?: string | null }>)
      .filter((e) => e.status !== "cancelled" && Date.parse(e.ends_at ?? e.starts_at) > Date.now() - 4 * 60 * 60_000)
      .slice(0, 8)
      .map((e) => ({ value: e.id, label: e.title, detail: formatInZone(e.starts_at, "dateShort", orgTimeZone) })));

  const [earlier, setEarlier] = useState<Earlier | null>(null);
  return (
    <>
    <EarlierTry what="poll" earlier={earlier} onClose={() => setEarlier(null)} />
    <QuickSheet<PollDraft>
      open={open}
      onClose={onClose}
      title="New poll"
      initial={NEW_POLL}
      submitLabel="Start the poll"
      steps={[
        {
          id: "question",
          question: "What do you want to ask?",
          content: ({ values, set }) => <Input aria-label="Question" placeholder="Which theme should we pick?" maxLength={200} value={values.question} onChange={(e) => set({ question: e.target.value })} />,
          check: (values) => (values.question.trim() ? undefined : "Write the question."),
        },
        {
          id: "options",
          question: "What can people pick?",
          content: ({ values, set }) => (
            <div className="space-y-3">
              {values.options.map((option, i) => (
                <Input key={i} label={`Choice ${i + 1}`} maxLength={100} value={option} onChange={(e) => set({ options: values.options.map((o, j) => (j === i ? e.target.value : o)) })} />
              ))}
              {values.options.length < MOST_OPTIONS && <Button variant="secondary" onClick={() => set({ options: [...values.options, ""] })}>Add a choice</Button>}
            </div>
          ),
          check: (values) => {
            const given = values.options.map((o) => o.trim().toLowerCase()).filter(Boolean);
            if (given.length < 2) return "Give people at least two choices.";
            return new Set(given).size < given.length ? "Two choices are the same." : undefined;
          },
        },
        {
          id: "event",
          question: "Which event is it for?",
          help: "People vote on the event's page.",
          content: ({ values, set }) => {
            if (!events.rows) return <Waiting what="the events" failed={events.failed} again={events.again} />;
            if (!events.rows.length) return <p className="text-sm">There is no upcoming event yet. Create one first, then add the poll to it.</p>;
            return <QuickChoices label="Which event is it for?" value={values.eventId} options={events.rows} onChange={(eventId) => set({ eventId })} />;
          },
          check: (values) => (values.eventId ? undefined : events.rows?.length === 0 ? "A poll needs an event. Create one first." : "Pick an event."),
        },
      ]}
      onSubmit={async (values, { clientKey }) => {
        const r = await send("/api/events/polls", { orgId, clientKey, eventId: values.eventId, question: values.question.trim(), options: values.options.map((o) => o.trim()).filter(Boolean) }, "The poll wasn't started. Try again.");
        if (!r.ok && r.saved) {
          const { eventId, question, options } = r.saved as { eventId: string; question: string; options: string[] };
          setEarlier({ title: question, href: `/events/${eventId}`, lines: [options.join(", ")] });
          return;
        }
        if (!r.ok) return r.error;
        toast.success("Poll started");
        router.push(`/events/${values.eventId}`);
      }}
    />
    </>
  );
}
