"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { Check, Copy, Plus, QrCode, Share2 } from "lucide-react";
import { Button, Input } from "@/components/ui";
import { EventCoHosts, type CoHost } from "@/components/events/event-co-hosts";
import { PostEventToChapter } from "@/components/events/post-event-to-chapter";
import { approvalText, asksSafety, isEventType, type ApprovalSentTo } from "@/lib/event-safety";
import { formatQuickWhen, parseQuickWhen, quickEnd, quickWhenChips, usualTiming } from "@/lib/event-quick-time";
import { eventTemplatesForOrgType } from "@/lib/event-templates";

/** What the server sends to start from (GET /api/events/fast). */
export interface FastStart {
  /** Whether this chapter can name co-hosts: the server checks its kind and the shared events module. */
  coHosts?: boolean;
  usualPlace: string | null;
  last: {
    title: string;
    type: string;
    location: string | null;
  } | null;
}

interface Choice {
  id: string;
  label: string;
  type: string;
  title: string;
}

/** The picture cards, in the order the lane asks for. */
const GREEK_ORDER = ["mixer", "date_party", "formal", "chapter_meeting", "philanthropy", "tailgate"];
const SIZE_CHOICES = [25, 50, 100, 150, 250];
type Extra = "rsvpLimit" | "dresscode" | "playlistUrl" | "pointValue" | "budgetAmount" | "repeatWeeks";
const EXTRAS: Array<{ id: Extra; label: string; field: string; inputMode?: "numeric" | "url" }> = [
  { id: "rsvpLimit", label: "Guest limit", field: "Most guests", inputMode: "numeric" },
  { id: "dresscode", label: "Dress code", field: "Dress code" },
  { id: "playlistUrl", label: "Playlist", field: "Playlist link", inputMode: "url" },
  { id: "pointValue", label: "Points", field: "Points for going", inputMode: "numeric" },
  { id: "budgetAmount", label: "Budget", field: "Budget in dollars", inputMode: "numeric" },
  { id: "repeatWeeks", label: "Repeat weekly", field: "How many weeks in all (2 to 26)", inputMode: "numeric" },
];

export function eventChoices(orgType: string): Choice[] {
  const templates = eventTemplatesForOrgType(orgType).filter((t) => isEventType(t.eventType));
  const ordered = orgType === "fraternity" || orgType === "sorority"
    ? GREEK_ORDER.map((type) => templates.find((t) => t.eventType === type)).filter((t): t is NonNullable<typeof t> => Boolean(t))
    : templates;
  return ordered.slice(0, 6).map((t) => ({ id: t.id, label: t.label, type: t.eventType, title: t.title }));
}

interface Published {
  id: string;
  held: boolean;
  approval?: ApprovalSentTo;
  /** Saved; asking once more while an earlier try finishes setup. */
  pending: boolean;
  /** Saved, but we couldn't confirm that setup finished. */
  unsure?: boolean;
  series?: { weeks: number; created: number; failed: number } | null;
}

/**
 * The fast "New event" page (`fast_events`): what, when and where, then
 * Publish. Parties also answer the three safety questions; the server works
 * out the risk level from them and holds the event for approval when needed.
 */
export function FastNewEvent({ orgId, orgType, timeZone, start }: { orgId: string; orgType: string; timeZone: string; start: FastStart }) {
  const choices = useMemo(() => eventChoices(orgType), [orgType]);
  const [choice, setChoice] = useState<string | null>(null);
  const [type, setType] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [startsAt, setStartsAt] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [place, setPlace] = useState(start.usualPlace ?? "");
  const [alcohol, setAlcohol] = useState<boolean | null>(null);
  const [offCampus, setOffCampus] = useState<boolean | null>(null);
  const [people, setPeople] = useState("");
  const [extras, setExtras] = useState<Partial<Record<Extra, string>>>({});
  // Null until the "+ Co-host" chip is tapped.
  const [coHosts, setCoHosts] = useState<CoHost[] | null>(null);
  const canCoHost = start.coHosts === true;
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<Published | null>(null);
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  // The same for every try of this event, so a repeated tap saves it once.
  const clientKey = useRef<string | null>(null);
  const mounted = useRef(false);
  const doneHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { if (done) doneHeading.current?.focus(); }, [done]);

  const timing = usualTiming(type ?? "other");
  const chips = useMemo(() => quickWhenChips(timeZone, timing.hour), [timeZone, timing.hour]);
  const safety = type ? asksSafety(type) : false;

  /**
   * Picks the kind of event and a likely time (the first one-tap time), so the
   * page already looks finished. Safety answers are never carried over: each
   * event's answers are given for that event.
   */
  function pick(c: Choice | "last") {
    if (c === "last" && !start.last) return;
    const next = c === "last" ? start.last! : c;
    setError(null);
    setChoice(c === "last" ? "last" : c.id);
    setType(next.type);
    setTitle(next.title);
    if (c === "last") setPlace(start.last!.location ?? start.usualPlace ?? "");
    setAlcohol(null);
    setOffCampus(null);
    setPeople("");
    setTyped("");
    setStartsAt(quickWhenChips(timeZone, usualTiming(next.type).hour)[0]?.startsAt ?? null);
  }

  function readTyped(text: string) {
    setTyped(text);
    setError(null);
    const iso = parseQuickWhen(text, timeZone, new Date(), timing.hour);
    setStartsAt(iso);
  }

  const peopleCount = people.trim() ? Math.round(Number(people)) : null;

  /** A whole number from a "+ Add" field: "$1,200" reads as 1200. Undefined when empty, NaN when not a whole number. */
  const whole = (v?: string) => {
    const t = (v ?? "").replace(/[$,\s]/g, "");
    if (!t) return undefined;
    return /^\d+$/.test(t) ? Number(t) : NaN;
  };

  /** The first thing still missing, said plainly. */
  function missing(): string | null {
    if (!type) return "Pick a kind of event.";
    if (!title.trim()) return "Give the event a name.";
    if (!startsAt) return typed.trim() ? "That time didn't read right, or it has passed. Try something like Fri 9 PM." : "Pick a time.";
    if (safety && alcohol === null) return "Answer this first: Will there be alcohol?";
    if (safety && offCampus === null) return "Answer this first: Is it on or off campus?";
    if (safety && !(peopleCount && peopleCount >= 1)) return "Answer this first: About how many people?";
    const extraChecks: Array<[Extra, number, number, string]> = [
      ["rsvpLimit", 1, 100_000, "The guest limit needs to be a whole number."],
      ["pointValue", 1, 1_000, "Points need to be a whole number."],
      ["budgetAmount", 0, 1_000_000, "The budget needs to be a whole number of dollars."],
      ["repeatWeeks", 2, 26, "Repeat weekly needs a number of weeks from 2 to 26."],
    ];
    for (const [id, min, max, message] of extraChecks) {
      const n = whole(extras[id]);
      if (n !== undefined && (Number.isNaN(n) || n < min || n > max)) return message;
    }
    return null;
  }

  async function send(retried: boolean): Promise<void> {
    const num = whole;
    const body = {
      flow: "fast",
      orgId,
      clientKey: (clientKey.current ??= crypto.randomUUID()),
      title: title.trim(),
      type,
      startsAt,
      endsAt: startsAt && type ? quickEnd(startsAt, type) : null,
      location: place.trim() || null,
      ...(safety ? { alcohol, offCampus, expectedAttendance: peopleCount } : {}),
      ...(extras.rsvpLimit ? { rsvpLimit: num(extras.rsvpLimit) } : {}),
      ...(extras.dresscode ? { dresscode: extras.dresscode.trim() } : {}),
      ...(extras.playlistUrl ? { playlistUrl: extras.playlistUrl.trim() } : {}),
      ...(extras.pointValue ? { isPointOpportunity: true, pointValue: num(extras.pointValue) } : {}),
      ...(extras.budgetAmount ? { budgetAmount: num(extras.budgetAmount) } : {}),
      ...(extras.repeatWeeks ? { repeatWeeks: num(extras.repeatWeeks) } : {}),
      ...(coHosts?.length ? { coHostOrgIds: coHosts.map((c) => c.id) } : {}),
    };
    let res: Response;
    try {
      res = await fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch {
      setError(retried
        ? "Saved. Some setup may still be finishing. Open the event to check."
        : "Couldn't reach the server. Check your connection and tap Publish again.");
      if (retried) setDone((d) => (d ? { ...d, pending: false, unsure: true } : d));
      return;
    }
    const data = await res.json().catch(() => ({})) as { id?: string; error?: string; heldForApproval?: boolean; approval?: ApprovalSentTo; setupPending?: boolean; retryAfterMs?: number; series?: { weeks: number; created: number; failed: number } | null };
    if (!res.ok || !data.id) {
      if (retried) {
        setDone((d) => (d ? { ...d, pending: false, unsure: true } : d));
        return;
      }
      // The server's own words for what the person can fix; a plain sentence for the rest.
      setError([400, 403, 409].includes(res.status) && data.error ? data.error : "Couldn't publish. Tap Publish again.");
      return;
    }
    const stillPending = Boolean(data.setupPending);
    setDone({
      id: data.id,
      held: Boolean(data.heldForApproval),
      approval: data.approval,
      pending: stillPending && !retried,
      unsure: stillPending && retried,
      series: data.series ?? null,
    });
    // Saved, but an earlier try may still be finishing the checklist and alerts.
    if (data.setupPending && !retried) {
      await new Promise((r) => setTimeout(r, Math.min(Math.max(data.retryAfterMs ?? 30_000, 1_000), 35_000)));
      if (mounted.current) await send(true);
    }
  }

  async function publish() {
    const problem = missing();
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    await send(false);
    setSaving(false);
  }

  if (done) {
    const link = typeof window !== "undefined" ? `${window.location.origin}/events/${done.id}` : `/events/${done.id}`;
    const headline = done.pending
      ? "Saved. Finishing the last details"
      : done.unsure
        ? "Saved. Some setup may still be finishing"
        : done.held ? approvalText(done.approval ?? "nobody") : "Published";
    const weeksNote = done.series && done.series.failed > 0
      ? `${done.series.created} of ${done.series.weeks} weeks were saved. Open the event to add the rest.`
      : null;
    return (
      <section aria-live="polite" className="mx-auto flex max-w-md flex-col gap-4 p-4">
        <h1 ref={doneHeading} tabIndex={-1} className="m-0 text-xl font-semibold tracking-tight text-foreground outline-none">{headline}</h1>
        {done.unsure && <p className="m-0 text-sm text-foreground">Open the event to check its checklist and who was told.</p>}
        {weeksNote && <p className="m-0 text-sm text-foreground">{weeksNote}</p>}
        <p className="m-0 text-sm text-muted">
          {done.held
            ? "Members see it once its risk checklist is approved. You can share the link now."
            : `${title.trim()}, ${startsAt ? formatQuickWhen(startsAt, timeZone) : ""}`}
        </p>
        <div className="flex flex-col gap-2">
          <Button size="lg" icon={copied ? <Check size={16} /> : <Copy size={16} />} onClick={async () => {
            try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setError("Your browser didn't let us copy the link."); }
          }}>
            {copied ? "Link copied" : "Copy link"}
          </Button>
          {typeof navigator !== "undefined" && "share" in navigator && (
            <Button size="lg" variant="secondary" icon={<Share2 size={16} />} onClick={() => { void navigator.share({ title: title.trim(), url: link }).catch(() => {}); }}>
              Send to a group
            </Button>
          )}
          {/* Not while it waits for approval: members can't open it yet. */}
          {!done.held && !done.pending && startsAt && (
            <PostEventToChapter orgId={orgId} title={title.trim()} when={formatQuickWhen(startsAt, timeZone)} place={place.trim()} link={link} />
          )}
          <Button size="lg" variant="secondary" icon={<QrCode size={16} />} aria-expanded={showQr} onClick={() => setShowQr((v) => !v)}>
            {showQr ? "Hide QR code" : "Show QR code"}
          </Button>
          {showQr && <div className="flex justify-center rounded-card bg-white p-4"><QRCodeSVG value={link} size={200} aria-label="QR code for the event link" /></div>}
          <Link href={`/events/${done.id}`} className="inline-flex min-h-11 items-center justify-center text-sm font-medium text-foreground underline underline-offset-4">Open the event</Link>
        </div>
        {error && <p role="alert" className="m-0 text-[13px] text-error">{error}</p>}
      </section>
    );
  }

  const answer = (on: boolean, label: string, onClick: () => void) => (
    <button key={label} type="button" aria-pressed={on} onClick={onClick}
      className={`min-h-11 rounded-full border px-4 text-sm transition-colors duration-fast ${on ? "border-foreground bg-bg-subtle font-medium text-foreground" : "border-border text-foreground hover:bg-bg-subtle"}`}>
      {label}
    </button>
  );

  return (
    <form noValidate className="mx-auto flex max-w-md flex-col gap-6 p-4 pb-28" onSubmit={(e) => { e.preventDefault(); void publish(); }}>
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="m-0 text-xl font-semibold tracking-tight text-foreground">New event</h1>
        <Link href="/events/new?full=1" className="inline-flex min-h-11 items-center text-[13px] text-muted underline underline-offset-4">More options</Link>
      </div>

      <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
        <legend className="mb-2 text-sm font-medium text-foreground">What is it?</legend>
        <div className="grid grid-cols-2 gap-2">
          {start.last && (
            <button type="button" aria-pressed={choice === "last"} onClick={() => pick("last")}
              className={`col-span-2 flex min-h-12 flex-col items-start justify-center rounded-control border px-4 py-2 text-left ${choice === "last" ? "border-foreground bg-bg-subtle" : "border-border hover:bg-bg-subtle"}`}>
              <span className="text-sm font-medium text-foreground">Same as last time</span>
              <span className="text-xs text-muted">{start.last.title}</span>
            </button>
          )}
          {choices.map((c) => (
            <button key={c.id} type="button" aria-pressed={choice === c.id} onClick={() => pick(c)}
              className={`min-h-12 rounded-control border px-4 text-left text-sm font-medium text-foreground ${choice === c.id ? "border-foreground bg-bg-subtle" : "border-border hover:bg-bg-subtle"}`}>
              {c.label}
            </button>
          ))}
        </div>
        {type && <Input label="Name" value={title} onChange={(e) => { setTitle(e.target.value); setError(null); }} />}
      </fieldset>

      <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
        <legend className="mb-2 text-sm font-medium text-foreground">When?</legend>
        <div className="flex flex-wrap gap-2">
          {chips.map((c) => answer(startsAt === c.startsAt && !typed, c.label, () => { setStartsAt(c.startsAt); setTyped(""); setError(null); }))}
        </div>
        <Input label="Or type a time" placeholder="Fri 9 PM" value={typed} onChange={(e) => readTyped(e.target.value)} />
        {startsAt && type && (
          <p className="m-0 text-[13px] text-muted">
            {formatQuickWhen(startsAt, timeZone)} to {new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(quickEnd(startsAt, type))).replace(":00", "")}
          </p>
        )}
      </fieldset>

      <Input label="Where?" placeholder="The house" value={place} onChange={(e) => setPlace(e.target.value)} />

      {safety && (
        <fieldset className="m-0 flex flex-col gap-4 border-0 p-0">
          <legend className="mb-1 text-sm font-medium text-foreground">Three safety questions</legend>
          <div role="group" aria-label="Will there be alcohol?" className="flex flex-col gap-2">
            <span className="text-[13px] text-muted">Will there be alcohol?</span>
            <div className="flex gap-2">{answer(alcohol === true, "Yes", () => setAlcohol(true))}{answer(alcohol === false, "No", () => setAlcohol(false))}</div>
          </div>
          <div role="group" aria-label="Is it on or off campus?" className="flex flex-col gap-2">
            <span className="text-[13px] text-muted">Is it on or off campus?</span>
            <div className="flex gap-2">{answer(offCampus === false, "On campus", () => setOffCampus(false))}{answer(offCampus === true, "Off campus", () => setOffCampus(true))}</div>
          </div>
          <div role="group" aria-label="About how many people?" className="flex flex-col gap-2">
            <span className="text-[13px] text-muted">About how many people?</span>
            <div className="flex flex-wrap gap-2">{SIZE_CHOICES.map((n) => answer(peopleCount === n, String(n), () => setPeople(String(n))))}</div>
            <Input label="Or type a number" inputMode="numeric" value={people} onChange={(e) => setPeople(e.target.value.replace(/[^0-9]/g, ""))} />
          </div>
        </fieldset>
      )}

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          {canCoHost && coHosts === null && (
            <button type="button" onClick={() => setCoHosts([])}
              className="inline-flex min-h-11 items-center gap-1 rounded-full border border-dashed border-border px-3 text-[13px] text-muted hover:bg-bg-subtle">
              <Plus size={14} aria-hidden /> Co-host
            </button>
          )}
          {EXTRAS.filter((x) => extras[x.id] === undefined).map((x) => (
            <button key={x.id} type="button" onClick={() => setExtras((e) => ({ ...e, [x.id]: "" }))}
              className="inline-flex min-h-11 items-center gap-1 rounded-full border border-dashed border-border px-3 text-[13px] text-muted hover:bg-bg-subtle">
              <Plus size={14} aria-hidden /> {x.label}
            </button>
          ))}
        </div>
        {coHosts !== null && <EventCoHosts orgId={orgId} value={coHosts} onChange={(next) => { setCoHosts(next); setError(null); }} />}
        {EXTRAS.filter((x) => extras[x.id] !== undefined).map((x) => (
          <Input key={x.id} label={x.field} inputMode={x.inputMode} value={extras[x.id] ?? ""} onChange={(e) => setExtras((v) => ({ ...v, [x.id]: e.target.value }))} />
        ))}
      </div>

      <div className="fixed inset-x-0 bottom-0 border-t border-border bg-bg px-4 pt-3" style={{ paddingBottom: "calc(12px + env(safe-area-inset-bottom, 0px))" }}>
        <div className="mx-auto flex max-w-md flex-col gap-2">
          {error && <p role="alert" className="m-0 text-[13px] text-error">{error}</p>}
          <Button type="submit" size="lg" className="w-full" loading={saving}>Publish event</Button>
        </div>
      </div>
    </form>
  );
}
