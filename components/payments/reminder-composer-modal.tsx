"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { Button, Modal, Textarea } from "@/components/ui";
import { mutate } from "@/lib/client/mutate";
import type { MemberProfile } from "@/types";

interface ReminderComposerModalProps {
  open: boolean;
  onClose: () => void;
  orgId: string | null;
  members: MemberProfile[];
  onSent?: () => void;
}

type AudiencePreset = "all_members" | "unpaid_only" | "overdue_only" | "specific";
type SendVia = "in_app" | "email" | "both" | "sms" | "all";

interface ReminderCounts {
  people: number;
  inApp: number;
  email: number;
  text: number;
  optedOut: number;
  unreachable: number;
}

function countWords(c: ReminderCounts): string {
  const ways = [c.inApp && `${c.inApp} in the app`, c.email && `${c.email} by email`, c.text && `${c.text} by text`].filter(Boolean).join(", ");
  return [
    `Goes to ${c.people} ${c.people === 1 ? "person" : "people"}, one message each${ways ? ` (${ways})` : ""}.`,
    c.optedOut > 0 && `${c.optedOut} opted out of texts.`,
    c.unreachable > 0 && `${c.unreachable} can't be reached this way.`,
  ].filter(Boolean).join(" ");
}

const DEFAULT_MESSAGE =
  "Hi [First Name], this is a reminder that your dues of $[Amount] are due on [Date]. Please sign in to TouseOS to make a payment.";

export function ReminderComposerModal({
  open, onClose, orgId, members, onSent,
}: ReminderComposerModalProps) {
  const [body, setBody] = useState(DEFAULT_MESSAGE);
  const [audience, setAudience] = useState<AudiencePreset>("unpaid_only");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [memberMessages, setMemberMessages] = useState<Record<string, string>>({});
  const [memberSearch, setMemberSearch] = useState("");
  const [sendVia, setSendVia] = useState<SendVia>("both");
  const [includeHardship, setIncludeHardship] = useState(true);
  const [includePaymentPlans, setIncludePaymentPlans] = useState(true);
  const [loading, setLoading] = useState(false);

  const [counts, setCounts] = useState<ReminderCounts | null>(null);
  const [countError, setCountError] = useState<string | null>(null);

  // Who it goes to. The count and the send use exactly the same choice.
  const choice = useMemo(() => ({
    orgId,
    audience: { all_members: "all_members", unpaid_only: "unpaid_only", overdue_only: "overdue_only", specific: "individual" }[audience],
    memberIds: audience === "specific" ? selectedMemberIds : undefined,
    sendVia,
    includeHardship,
    includePaymentPlans,
  }), [orgId, audience, selectedMemberIds, sendVia, includeHardship, includePaymentPlans]);

  const count = useCallback(async () => {
    const r = await mutate<ReminderCounts>("/api/payments/remind", { body: { ...choice, preview: true } }, { silent: true, failure: "We couldn't count who this goes to." });
    return r;
  }, [choice]);

  useEffect(() => {
    if (!open || !orgId) return;
    let current = true;
    setCounts(null);
    setCountError(null);
    void count().then((r) => {
      if (!current) return;
      if (r.ok) setCounts(r.data);
      else setCountError(r.error);
    });
    return () => { current = false; };
  }, [open, orgId, count]);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members.slice(0, 8);
    return members.filter((m) => m.full_name.toLowerCase().includes(q)).slice(0, 8);
  }, [members, memberSearch]);

  function toggleMember(id: string) {
    setSelectedMemberIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
    setAudience("specific");
  }

  function removeChip(id: string) {
    setSelectedMemberIds((prev) => prev.filter((x) => x !== id));
    setMemberMessages((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  async function send() {
    if (!orgId || !body.trim() || !counts) return;
    setLoading(true);
    const r = await mutate<{ message: string }>("/api/payments/remind", {
      body: { ...choice, body: body.trim(), memberMessages: audience === "specific" ? memberMessages : undefined, expectedCount: counts.people },
    }, { failure: "No reminders were sent. Try again." });
    setLoading(false);
    if (!r.ok) {
      // Someone paid, or was added, since the count was shown.
      if (r.status === 409) {
        const again = await count();
        if (again.ok) setCounts(again.data);
      }
      return;
    }
    toast.success(r.data.message);
    onClose();
    onSent?.();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Send reminders"
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            loading={loading}
            onClick={send}
            disabled={!body.trim() || !counts || counts.people === 0}
          >
            {counts && counts.people > 0 ? `Send to ${counts.people} ${counts.people === 1 ? "person" : "people"}` : "Send reminders"}
          </Button>
        </>
      }
    >
      <div className="ds-page-stack" style={{ gap: 16 }}>
        <div className="ds-field">
          <label className="type-label" htmlFor="reminder-to">To</label>
          <select
            id="reminder-to"
            className="ds-input"
            value={audience}
            onChange={(e) => setAudience(e.target.value as AudiencePreset)}
          >
            <option value="all_members">All members with dues on file</option>
            <option value="unpaid_only">Unpaid only</option>
            <option value="overdue_only">Overdue only</option>
            <option value="specific">Pick individual members</option>
          </select>
          {audience === "specific" && (
            <>
              <input
                className="ds-input"
                type="search"
                placeholder="Search members by name…"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                style={{ marginTop: 8 }}
              />
              {filteredMembers.length > 0 && (
                <ul className="ds-autocomplete-list" style={{ position: "relative", marginTop: 4 }}>
                  {filteredMembers.map((m) => (
                    <li key={m.id} role="option" aria-selected={selectedMemberIds.includes(m.id)}>
                      <button
                        type="button"
                        className="ds-autocomplete-item"
                        onClick={() => toggleMember(m.id)}
                      >
                        <span style={{ fontWeight: selectedMemberIds.includes(m.id) ? 600 : 400 }}>{m.full_name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {selectedMemberIds.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
              {selectedMemberIds.map((id) => {
                const m = members.find((x) => x.id === id);
                return (
                  <button
                    key={id}
                    type="button"
                    className="ds-chip"
                    onClick={() => removeChip(id)}
                    aria-label={`Remove ${m?.full_name ?? "member"}`}
                  >
                    {m?.full_name ?? "Member"} ×
                  </button>
                );
              })}
            </div>
          )}
          <p className="type-small" style={{ color: "var(--color-text-tertiary)", marginTop: 4 }}>
            {countError ?? (counts ? countWords(counts) : "Counting…")}
          </p>
        </div>

        {audience === "specific" && selectedMemberIds.length > 0 ? (
          <div className="space-y-3">
            <p className="type-label">Personalize each message</p>
            {selectedMemberIds.map((id) => {
              const m = members.find((x) => x.id === id);
              return (
                <Textarea
                  key={id}
                  label={m?.full_name ?? "Member"}
                  value={memberMessages[id] ?? body}
                  onChange={(e) => setMemberMessages({ ...memberMessages, [id]: e.target.value })}
                  rows={3}
                />
              );
            })}
            <p className="type-small" style={{ color: "var(--color-text-tertiary)" }}>
              Use [First Name], $[Amount], and [Date] — they are filled in automatically for each person.
            </p>
          </div>
        ) : (
          <Textarea
            label="Message"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={5}
            style={{ minHeight: 120 }}
          />
        )}

        <div className="ds-field">
          <span className="type-label">Exclude from reminders</span>
          <div className="ds-page-stack" style={{ gap: 8 }}>
            <label className="type-small" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                type="checkbox"
                checked={!includeHardship}
                onChange={(e) => setIncludeHardship(!e.target.checked)}
              />
              Members with approved hardship requests
            </label>
            <label className="type-small" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                type="checkbox"
                checked={!includePaymentPlans}
                onChange={(e) => setIncludePaymentPlans(!e.target.checked)}
              />
              Members on active payment plans
            </label>
          </div>
        </div>

        <div className="ds-field">
          <span className="type-label">Send via</span>
          <div className="ds-segment-group">
            {([
              ["in_app", "In-app"],
              ["email", "Email"],
              ["sms", "Text message"],
              ["both", "App and email"],
              ["all", "Everything"],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`ds-segment ${sendVia === value ? "ds-segment-active" : ""}`}
                onClick={() => setSendVia(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
