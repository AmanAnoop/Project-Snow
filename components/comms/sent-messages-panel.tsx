"use client";

import { useCallback, useEffect, useState } from "react";
import { Mail, MessageSquare, RefreshCw } from "lucide-react";
import toast from "react-hot-toast";
import { Alert, Badge, Button, Card, EmptyState, LocalTime, Spinner } from "@/components/ui";

interface SentMessage {
  id: string;
  channel: "sms" | "email";
  title: string | null;
  body: string;
  audience: string[] | string | null;
  status: string;
  scheduled_for: string;
  recipient_count: number | null;
  is_emergency: boolean;
  approval_required: boolean;
  created_by: string | null;
  counts: { waiting: number; sent: number; delivered: number; failed: number; skipped: number };
  problems: Array<{ name: string; status: string; reason: string }>;
}

const AUDIENCE_LABEL: Record<string, string> = {
  all: "Everyone in the chapter",
  active: "Everyone in the chapter",
  officers: "Officers",
  new_members: "New members",
  unpaid: "Members who owe dues",
  alumni: "Alumni",
};

function audienceOf(m: SentMessage): string {
  return Array.isArray(m.audience) ? (m.audience[0] ?? "") : String(m.audience ?? "");
}

const STATUS_LABEL: Record<string, { label: string; color: "green" | "red" | "yellow" | "blue" | "gray" }> = {
  pending_approval: { label: "Waiting for approval", color: "yellow" },
  scheduled: { label: "Scheduled", color: "blue" },
  sending: { label: "Sending", color: "blue" },
  sent: { label: "Sent", color: "green" },
  failed: { label: "Not sent", color: "red" },
  cancelled: { label: "Cancelled", color: "gray" },
  rejected: { label: "Turned down", color: "gray" },
};

interface SentMessagesPanelProps {
  orgId: string;
  userId: string | null;
  /** Bump to reload after sending something. */
  refreshKey?: number;
}

/**
 * Chapter texts and emails, with what happened to each: how many went out,
 * reached the phone, or failed, and who it failed for. A text to the whole
 * chapter that waits for approval can be approved here by a second officer.
 */
export function SentMessagesPanel({ orgId, userId, refreshKey = 0 }: SentMessagesPanelProps) {
  const [messages, setMessages] = useState<SentMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/comms/deliveries?orgId=${encodeURIComponent(orgId)}`);
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setMessages((data as { messages?: SentMessage[] }).messages ?? []);
      setError(null);
    } else {
      setError((data as { error?: string }).error ?? "Sent messages could not be loaded. Try again.");
    }
    setLoading(false);
  }, [orgId]);

  useEffect(() => { void load(); }, [load, refreshKey]);

  async function review(m: SentMessage, approve: boolean) {
    setBusy(m.id);
    const res = await fetch("/api/comms/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The words and audience shown here: if the text changed since, nothing is approved.
      body: JSON.stringify({ orgId, id: m.id, approve, expectedBody: m.body, expectedAudience: audienceOf(m) }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) {
      toast.error((data as { error?: string }).error ?? "That could not be saved. Try again.");
      return;
    }
    toast.success((data as { message?: string }).message ?? (approve ? "Approved" : "Turned down"));
    void load();
  }

  if (loading && messages.length === 0) {
    return <div className="flex justify-center py-8"><Spinner /></div>;
  }

  if (error) return <Alert type="error" title={error} />;

  if (messages.length === 0) {
    return (
      <EmptyState
        icon={<MessageSquare size={20} />}
        title="No chapter texts or emails yet"
        description="Texts and emails you send to the chapter show here, with who got them."
      />
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <Button size="sm" variant="secondary" icon={<RefreshCw size={14} />} onClick={() => void load()}>Refresh</Button>
      </div>
      {messages.map((m) => {
        const status = STATUS_LABEL[m.status] ?? { label: m.status, color: "gray" as const };
        const reached = m.counts.sent + m.counts.delivered;
        const canReview = m.status === "pending_approval" && m.created_by !== userId;
        return (
          <Card key={m.id} padding="sm">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {m.channel === "sms" ? <MessageSquare size={14} aria-hidden /> : <Mail size={14} aria-hidden />}
                  <p className="text-sm font-semibold">{m.channel === "sms" ? "Text" : (m.title ?? "Email")}</p>
                  <Badge label={status.label} color={status.color} />
                  {m.is_emergency && <Badge label="Emergency" color="red" />}
                </div>
                <p className="mt-1 text-xs text-muted-foreground"><LocalTime iso={m.scheduled_for} /></p>
                <p className="mt-1 text-xs text-muted-foreground">To: {AUDIENCE_LABEL[audienceOf(m)] ?? "Unknown group"}</p>
                <p className={m.status === "pending_approval" ? "mt-1 whitespace-pre-wrap text-sm" : "mt-1 line-clamp-2 text-sm"}>{m.body}</p>
                {m.status === "pending_approval" && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {canReview
                      ? `Goes to ${m.recipient_count ?? 0} people once you approve it.`
                      : "Another officer who can send chapter texts needs to approve it."}
                  </p>
                )}
                {["sending", "sent", "failed"].includes(m.status) && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {reached} went out
                    {m.channel === "sms" ? `, ${m.counts.delivered} reached the phone` : ""}
                    {m.counts.waiting > 0 ? `, ${m.counts.waiting} still going out` : ""}
                    {m.counts.failed > 0 ? `, ${m.counts.failed} failed` : ""}
                    {m.counts.skipped > 0 ? `, ${m.counts.skipped} not sent` : ""}
                  </p>
                )}
                {m.problems.length > 0 && (
                  <button
                    type="button"
                    className="mt-1 text-xs text-greek-600 hover:underline"
                    onClick={() => setOpen(open === m.id ? null : m.id)}
                  >
                    {open === m.id ? "Hide who didn't get it" : "See who didn't get it"}
                  </button>
                )}
                {open === m.id && (
                  <ul className="mt-2 space-y-1">
                    {m.problems.map((p, i) => (
                      <li key={`${m.id}-${i}`} className="text-xs">
                        <span className="font-medium">{p.name}</span>: {p.reason || (p.status === "failed" ? "It could not be sent." : "Not sent.")}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {canReview && (
                <div className="flex flex-shrink-0 flex-col gap-2">
                  <Button size="sm" disabled={busy === m.id} onClick={() => void review(m, true)}>Approve</Button>
                  <Button size="sm" variant="secondary" disabled={busy === m.id} onClick={() => void review(m, false)}>Turn down</Button>
                </div>
              )}
            </div>
          </Card>
        );
      })}
    </div>
  );
}
