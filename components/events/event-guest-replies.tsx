"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { GUEST_STATUS_WORDS, type GuestReplyStatus } from "@/lib/event-guest-reply";

interface GuestRow { id: string; name: string; status: GuestReplyStatus; let_in: boolean }

/**
 * For officers who manage events, behind `fast_events`: let guests reply by
 * link without an account, and let guests in so they see the address. Shows
 * nothing when the chapter doesn't have the feature.
 */
export function EventGuestReplies({ eventId, inviteOnly }: { eventId: string; inviteOnly: boolean }) {
  const [state, setState] = useState<{ open: boolean; replies: GuestRow[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/guests`);
      if (!res.ok) { setFailed(res.status >= 500); return setState(null); }
      const data = await res.json() as { enabled: boolean; open?: boolean; replies?: GuestRow[] };
      setState(data.enabled ? { open: Boolean(data.open), replies: data.replies ?? [] } : null);
    } catch {
      setFailed(true);
    }
  }, [eventId]);
  useEffect(() => { void load(); }, [load]);

  async function change(body: Record<string, unknown>, busyKey: string): Promise<Record<string, unknown> | null> {
    setBusy(busyKey);
    setError(null);
    try {
      const res = await fetch(`/api/events/${encodeURIComponent(eventId)}/guests`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError([400, 403, 404].includes(res.status) && typeof data.error === "string" ? data.error : "That didn't save. Try again.");
        return null;
      }
      return data;
    } catch {
      setError("Couldn't reach the server. Try again.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  if (failed) {
    return (
      <section className="border-t border-border pt-4">
        <p className="m-0 text-sm text-muted">{"Guest replies didn't load."}</p>
        <Button variant="ghost" size="sm" className="mt-2 min-h-11" onClick={() => void load()}>Try again</Button>
      </section>
    );
  }
  if (!state) return null;

  const link = typeof window !== "undefined" ? `${window.location.origin}/p/${eventId}` : `/p/${eventId}`;
  const waiting = state.replies.filter((r) => !r.let_in && r.status !== "declined").length;

  return (
    <section aria-labelledby="guest-replies-title" className="flex flex-col gap-3 border-t border-border pt-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id="guest-replies-title" className="m-0 text-xs font-medium text-muted">
          Guests without an account <span className="ml-1 font-mono text-[11px] text-tertiary">{state.replies.length}</span>
        </h2>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[13px] text-foreground">
          <input type="checkbox" className="size-5" checked={state.open} disabled={busy === "open"}
            onChange={async (e) => {
              const next = e.target.checked;
              const saved = await change({ open: next }, "open");
              if (saved) setState((s) => (s ? { ...s, open: Boolean(saved.open) } : s));
            }} />
          Guests can reply by link
        </label>
      </div>
      {state.open && (
        <>
          <p className="m-0 text-[13px] text-muted">
            {inviteOnly
              ? "Guests give their name and tap Going, Maybe or Can't go. They see where it is only after you let them in."
              : "Guests give their name and tap Going, Maybe or Can't go. This event is public, so its page already shows the address."}
            {" Turning this off stops new replies; guests you let in keep seeing the details."}
          </p>
          <Button variant="secondary" size="lg" icon={copied ? <Check size={16} /> : <Copy size={16} />} onClick={async () => {
            try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setError("Your browser didn't let us copy the link."); }
          }}>
            {copied ? "Guest link copied" : "Copy guest link"}
          </Button>
        </>
      )}
      {state.replies.length === 0 ? (
        state.open && <p className="m-0 text-sm text-muted">No guest replies yet.</p>
      ) : (
        <>
          {waiting > 0 && <p className="m-0 text-[13px] text-foreground">{waiting} waiting to be let in</p>}
          <ul className="m-0 list-none p-0">
            {state.replies.map((r) => (
              <li key={r.id} className="flex min-h-12 items-center gap-3 border-b border-border py-1">
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                  {r.name}
                  {r.let_in && <span className="ml-2 text-xs text-muted">On the list</span>}
                </span>
                <Badge label={GUEST_STATUS_WORDS[r.status]} color={r.status === "going" ? "green" : r.status === "maybe" ? "yellow" : "gray"} />
                {r.status !== "declined" && (
                  <Button size="sm" variant={r.let_in ? "ghost" : "secondary"} className="min-h-11" loading={busy === r.id}
                    aria-label={r.let_in ? `Take ${r.name} off the list` : `Let ${r.name} in`}
                    onClick={async () => {
                      const saved = await change({ replyId: r.id, letIn: !r.let_in }, r.id);
                      if (saved) setState((s) => (s ? { ...s, replies: s.replies.map((x) => (x.id === r.id ? { ...x, let_in: Boolean(saved.letIn) } : x)) } : s));
                    }}>
                    {r.let_in ? "Remove" : "Let in"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <p role="alert" className="m-0 text-[13px] text-error">{error}</p>}
    </section>
  );
}
