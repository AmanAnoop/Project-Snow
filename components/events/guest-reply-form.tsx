"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input } from "@/components/ui";
import { GUEST_STATUS_WORDS, type GuestReplyStatus, type GuestView } from "@/lib/event-guest-reply";

const ANSWERS: GuestReplyStatus[] = ["going", "maybe", "declined"];

/** This phone's reply key for one event: kept so the guest can change their answer. */
function replyKeyFor(eventId: string): string {
  const name = `touse-guest-reply:${eventId}`;
  try {
    const saved = window.localStorage.getItem(name);
    if (saved && /^[0-9a-f-]{36}$/i.test(saved)) return saved;
    const made = crypto.randomUUID();
    window.localStorage.setItem(name, made);
    return made;
  } catch {
    return crypto.randomUUID(); // private browsing: still works, just not remembered
  }
}

/**
 * Reply by link, no account: a name, then one tap on Going, Maybe or Can't go.
 * Says "saved" only after the server has saved it. The address shows only once
 * an officer has let this guest in.
 */
export function GuestReplyForm({ eventId, timeZone }: { eventId: string; timeZone: string }) {
  const [view, setView] = useState<GuestView | null | undefined>(undefined);
  const [name, setName] = useState("");
  const [sending, setSending] = useState<GuestReplyStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = useRef<string | null>(null);

  useEffect(() => {
    key.current = replyKeyFor(eventId);
    let current = true;
    fetch(`/api/events/guest-reply?event_id=${encodeURIComponent(eventId)}&key=${encodeURIComponent(key.current)}`)
      .then(async (res) => (res.ok ? ((await res.json()) as GuestView) : null))
      .then((v) => {
        if (!current) return;
        setView(v);
        if (v?.reply) setName(v.reply.name);
      })
      .catch(() => { if (current) setView(null); });
    return () => { current = false; };
  }, [eventId]);

  async function reply(status: GuestReplyStatus) {
    if (sending) return;
    if (!name.trim()) {
      setError("Add your name first.");
      return;
    }
    setSending(status);
    setError(null);
    try {
      const res = await fetch("/api/events/guest-reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId, replyKey: key.current, name: name.trim(), status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError([400, 404, 409, 429].includes(res.status) && typeof data.error === "string" ? data.error : "That didn't save. Try again.");
      else setView(data as GuestView);
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    }
    setSending(null);
  }

  // Nothing to show when the event doesn't take link replies.
  if (view === undefined) return <div aria-busy="true" className="h-32 animate-pulse rounded-card bg-bg-subtle" />;
  if (!view) return null;

  const when = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    .format(new Date(view.startsAt)).replace(":00", "");

  return (
    <section aria-labelledby="guest-reply-title" className="flex flex-col gap-3 border-t border-border pt-4">
      <h2 id="guest-reply-title" className="m-0 text-base font-semibold text-foreground">
        {view.reply ? `You said: ${GUEST_STATUS_WORDS[view.reply.status]}` : "Are you coming?"}
      </h2>
      {view.reply?.letIn && view.reply.status !== "declined" ? (
        <p className="m-0 text-sm text-foreground">
          {`You're on the list for ${when}.`}{view.address ? ` The address is ${view.address}.` : ""}
        </p>
      ) : view.reply && view.reply.status !== "declined" ? (
        <p className="m-0 text-sm text-muted">
          {view.inviteOnly
            ? "Saved. Come back to this page after the host lets you in to see where it is."
            : "Saved. The host can see your answer."}
        </p>
      ) : (
        <p className="m-0 text-sm text-muted">No account needed. Just your name.</p>
      )}
      {view.open ? (
        <>
          <Input label="Your name" autoComplete="name" maxLength={80} value={name} onChange={(e) => { setName(e.target.value); setError(null); }} />
          <div role="group" aria-label="Are you coming?" className="grid grid-cols-3 gap-2">
            {ANSWERS.map((a) => (
              <Button key={a} type="button" size="lg" variant={view.reply?.status === a ? "primary" : "secondary"}
                aria-pressed={view.reply?.status === a} loading={sending === a} disabled={Boolean(sending)} onClick={() => void reply(a)}>
                {GUEST_STATUS_WORDS[a]}
              </Button>
            ))}
          </div>
        </>
      ) : (
        <p className="m-0 text-sm text-muted">Replies for this event are closed.</p>
      )}
      {error && <p role="alert" className="m-0 text-[13px] text-error">{error}</p>}
    </section>
  );
}
