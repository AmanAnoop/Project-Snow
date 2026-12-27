"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Textarea } from "@/components/ui";
import type { ThreadMessage } from "@/app/api/reimbursements/messages/route";
import { formatDate } from "@/lib/utils";

/**
 * "Needs info" as a short thread (#294): what the officer asked and what the
 * requester answered. Answering sends the request back for approval. Shows
 * nothing when nobody has asked.
 */
export function ReimbursementThread({ requestId, status, isRequester, onAnswered }: {
  requestId: string;
  status: string;
  isRequester: boolean;
  /** The answer is saved, and the request is waiting for approval again. False when it was an earlier try that got through. */
  onAnswered: (now: boolean) => void;
}) {
  const [messages, setMessages] = useState<ThreadMessage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const clientKey = useRef<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    setFailed(false);
    try {
      const res = await fetch(`/api/reimbursements/messages?id=${encodeURIComponent(requestId)}`, { cache: "no-store" });
      const data = res.ok ? ((await res.json()) as { messages: ThreadMessage[] }) : null;
      if (mine !== latest.current) return;
      if (data) setMessages(data.messages);
      else setFailed(true);
    } catch {
      if (mine === latest.current) setFailed(true);
    }
  }, [requestId]);

  useEffect(() => {
    setMessages(null);
    setAnswer("");
    setError(null);
    clientKey.current = null;
    void load();
    return () => { latest.current += 1; };
  }, [load]);

  async function send() {
    const sent = answer;
    if (!sent.trim()) { setError("Write your answer first."); return; }
    setSending(true);
    setError(null);
    clientKey.current ??= crypto.randomUUID();
    try {
      const res = await fetch("/api/reimbursements/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: requestId, message: sent.trim(), client_key: clientKey.current }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string; alreadySent?: boolean } | null;
        if (data?.alreadySent) {
          // The first try got through and this text is different: keep it, ready to send as its own answer.
          clientKey.current = null;
          await load();
          onAnswered(false);
        }
        setError(data?.error ?? "The answer wasn't sent. Try again.");
        return;
      }
      clientKey.current = null;
      // Only what was sent is cleared, never something typed since.
      setAnswer((now) => (now === sent ? "" : now));
      await load();
      onAnswered(true);
    } catch {
      setError("Couldn't reach the server. Send it again; it's only saved once.");
    } finally {
      setSending(false);
    }
  }

  if (failed && !messages) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-[13px] text-foreground">Couldn&apos;t load the questions on this request.</p>
        <Button type="button" size="sm" variant="secondary" onClick={() => { void load(); }}>Try again</Button>
      </div>
    );
  }
  if (!messages || messages.length === 0) return null;

  const canAnswer = isRequester && (status === "needs_info" || status === "submitted");
  return (
    <section aria-label="Questions and answers" className="space-y-3 rounded-control border border-border p-3">
      <ol className="m-0 list-none space-y-3 p-0">
        {messages.map((m) => (
          <li key={m.id}>
            <p className="m-0 text-xs text-muted">
              {m.mine ? "You" : m.name ?? (m.from_requester ? "Requester" : "Officer")} {m.from_requester ? "answered" : "asked"} · {formatDate(m.created_at)}
            </p>
            <p className="m-0 whitespace-pre-wrap break-words text-sm text-foreground">{m.body}</p>
          </li>
        ))}
      </ol>
      {canAnswer && (
        <div className="space-y-2">
          <Textarea
            label={status === "needs_info" ? "Your answer" : "Add to your answer"}
            rows={2}
            maxLength={1000}
            value={answer}
            readOnly={sending}
            onChange={(e) => {
              setAnswer(e.target.value);
              setError(null);
            }}
          />
          {error && <p role="alert" className="m-0 text-[13px] text-error">{error}</p>}
          <Button type="button" loading={sending} onClick={() => { void send(); }}>
            {status === "needs_info" ? "Send answer" : "Send"}
          </Button>
          {status === "needs_info" && <p className="m-0 text-[13px] text-muted">This sends your request back for approval.</p>}
        </div>
      )}
    </section>
  );
}
