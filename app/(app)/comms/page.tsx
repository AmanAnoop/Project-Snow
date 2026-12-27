"use client";

import { useState, useEffect, useCallback } from "react";
import { localInputToIso } from "@/lib/datetime-local";
import {
  Mail, Plus, Send,
} from "lucide-react";
import toast from "react-hot-toast";
import { toastResponseError } from "@/lib/client/mutate";
import {
  Alert, Button, Card,
  Modal, PageHeader, SearchInput, Tabs, Textarea, useConfirm
} from "@/components/ui";
import type { Announcement } from "@/types";
import { AnnouncementFeed, COMMS_AUDIENCES } from "@/components/comms/announcement-feed";
import { ScheduledMessagesPanel } from "@/components/comms/scheduled-messages-panel";
import { SentMessagesPanel } from "@/components/comms/sent-messages-panel";
import { CommsAnalyticsPanel } from "@/components/comms/comms-analytics-panel";
import { useOrg } from "@/hooks/use-org";
import { useQuickSheets } from "@/hooks/use-quick-sheets";
import { MessageChapterSheet } from "@/components/comms/message-chapter-sheet";
import { usePermissions } from "@/hooks/use-permissions";

// Texting and email keys are set for all of TouseOS by its team, not by a
// chapter, so these say plainly that there is nothing for officers to set up.
const TEXTING_OFF = "Texts won't send yet. TouseOS turns texting on for every chapter, so there is nothing for you to set up.";
const EMAIL_OFF = "Email won't send yet. TouseOS turns email on for every chapter, so there is nothing for you to set up.";

export default function CommsPage() {
  const confirm = useConfirm();
  const { orgId, orgName, userId, loading: orgLoading } = useOrg();
  // Behind short_menu: one sheet to message the chapter (#280).
  const { access: quickSheets, refresh: refreshQuickSheets, recount: quickRecount } = useQuickSheets(orgId);
  const quickPost = quickSheets?.canPost === true;
  const [quickOpen, setQuickOpen] = useState(false);
  // Bumped after More options, so the sheet starts empty next time rather than keep text moved to the full form.
  const [quickSheetRound, setQuickSheetRound] = useState(0);
  const permissions = usePermissions();
  const canManageComms = !permissions.loading && permissions.can("send_mass_texts");
  const [tab, setTab] = useState("announcements");
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [composeOpen, setComposeOpen] = useState(false);
  const [emailBlastOpen, setEmailBlastOpen] = useState(false);
  const [query, setQuery] = useState("");

  const [draft, setDraft] = useState({
    title: "", body: "", audience: "all", pinned: false, sendSms: false,
  });

  const [emailDraft, setEmailDraft] = useState({
    subject: "", body: "", audience: "all",
  });
  const [smsOpen, setSmsOpen] = useState(false);
  const [smsDraft, setSmsDraft] = useState({ body: "", audience: "active", emergency: false });
  const [smsPreview, setSmsPreview] = useState<{
    willReceive: number; total: number; noContact: number; turnedOff: number; optedOut: number; needsApproval: boolean;
  } | null>(null);
  const [smsSending, setSmsSending] = useState(false);
  const [smsPreviewError, setSmsPreviewError] = useState<string | null>(null);
  const [sentRefresh, setSentRefresh] = useState(0);
  const [scheduledMessages, setScheduledMessages] = useState<Array<Record<string, unknown>>>([]);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleDraft, setScheduleDraft] = useState({
    channel: "announcement", title: "", body: "", audience: "all", scheduledFor: "",
  });
  const [twilioLive, setTwilioLive] = useState<boolean | null>(null);
  const [resendLive, setResendLive] = useState<boolean | null>(null);

  const loadScheduled = useCallback(async (oid: string) => {
    const res = await fetch(`/api/comms/schedule?orgId=${oid}`);
    if (res.ok) {
      const { messages } = await res.json();
      setScheduledMessages(messages ?? []);
    }
    // Push this chapter's due messages along (officers who send chapter messages only).
    await fetch("/api/comms/process-scheduled", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId: oid }),
    }).catch(() => undefined);
    const res2 = await fetch(`/api/comms/schedule?orgId=${oid}`);
    if (res2.ok) {
      const { messages } = await res2.json();
      setScheduledMessages(messages ?? []);
    }
  }, []);

  const loadAnnouncements = useCallback(async (oid: string) => {
    setLoading(true);
    const res = await fetch(`/api/comms/announcements?org_id=${encodeURIComponent(oid)}`);
    if (res.ok) {
      setAnnouncements((await res.json()) as Announcement[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetch("/api/integrations/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const twilio = data?.integrations?.find((i: { id: string }) => i.id === "twilio");
        const resend = data?.integrations?.find((i: { id: string }) => i.id === "resend");
        setTwilioLive(Boolean(twilio?.live));
        setResendLive(Boolean(resend?.live));
      })
      .catch(() => setTwilioLive(false));
  }, []);

  useEffect(() => {
    if (orgLoading) return;
    if (!orgId) {
      setLoading(false);
      return;
    }
    loadAnnouncements(orgId);
    loadScheduled(orgId);
  }, [orgId, orgLoading, loadAnnouncements, loadScheduled]);

  async function postAnnouncement() {
    if (!orgId || !draft.title || !draft.body) return;
    const res = await fetch("/api/comms/announcements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        title: draft.title,
        body: draft.body,
        audience: draft.audience,
        pinned: draft.pinned,
        sendSms: draft.sendSms,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(data.error ?? "The announcement could not be posted. Try again."); return; }
    const smsNotice = (data as { smsNotice?: string | null }).smsNotice;
    toast.success(smsNotice ? `Announcement posted. ${smsNotice}` : "Announcement posted");
    if (smsNotice) setSentRefresh((n) => n + 1);
    setComposeOpen(false);
    setDraft({ title: "", body: "", audience: "all", pinned: false, sendSms: false });
    loadAnnouncements(orgId);
  }

  async function scheduleMessage() {
    if (!orgId || !scheduleDraft.body || !scheduleDraft.scheduledFor) return;
    const res = await fetch("/api/comms/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, ...scheduleDraft, scheduledFor: localInputToIso(scheduleDraft.scheduledFor) }),
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      toast.success((data as { notice?: string }).notice ?? "Scheduled.");
      setScheduleOpen(false);
      setScheduleDraft({ channel: "announcement", title: "", body: "", audience: "all", scheduledFor: "" });
      loadScheduled(orgId);
    } else void toastResponseError(res, "Failed to schedule");
  }

  async function cancelScheduled(id: string) {
    const res = await fetch(`/api/comms/schedule?id=${id}`, { method: "DELETE" });
    if (!res.ok) {
      void toastResponseError(res, "The message could not be cancelled. Try again.");
      return;
    }
    if (orgId) loadScheduled(orgId);
    setSentRefresh((n) => n + 1);
    toast.success("Cancelled. It will not be sent.");
  }

  // The exact number of people a text will reach, before it is sent.
  useEffect(() => {
    if (!smsOpen || !orgId) return;
    let cancelled = false;
    setSmsPreview(null);
    setSmsPreviewError(null);
    fetch("/api/comms/sms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, audience: smsDraft.audience, channel: "sms", preview: true, emergency: smsDraft.emergency }),
    })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (r.ok) setSmsPreview(data);
        else setSmsPreviewError((data as { error?: string }).error ?? "We couldn't count who will get this text. Try again.");
      })
      .catch(() => { if (!cancelled) setSmsPreviewError("We couldn't count who will get this text. Check your connection and try again."); });
    return () => { cancelled = true; };
  }, [smsOpen, orgId, smsDraft.audience, smsDraft.emergency]);

  async function sendSmsBlast() {
    if (!orgId || !smsDraft.body.trim() || smsSending) return;
    const count = smsPreview?.willReceive ?? 0;
    const people = `${count} ${count === 1 ? "person" : "people"}`;
    const question = smsDraft.emergency
      ? { title: `Send this emergency text to ${people} now?`, description: "It skips approval and is recorded in the activity log.", confirmLabel: `Send to ${people}`, danger: true }
      : smsPreview?.needsApproval
        ? { title: `Save this text for ${people}?`, description: "A second officer has to approve it before it goes out.", confirmLabel: "Save for approval" }
        : { title: `Send this text to ${people}?`, confirmLabel: `Send to ${people}` };
    if (!(await confirm(question))) return;
    setSmsSending(true);
    const res = await fetch("/api/comms/sms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId, body: smsDraft.body, audience: smsDraft.audience, channel: "sms", emergency: smsDraft.emergency,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setSmsSending(false);
    if (!res.ok) {
      toast.error((data as { error?: string }).error ?? "The text could not be sent. Try again.");
      return;
    }
    toast.success((data as { message?: string }).message ?? "Saved.");
    setSmsOpen(false);
    setSmsDraft({ body: "", audience: "active", emergency: false });
    setSentRefresh((n) => n + 1);
    setTab("sent");
  }

  async function sendEmailBlast() {
    if (!orgId || !emailDraft.subject || !emailDraft.body) return;
    const res = await fetch("/api/comms/email-blast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, ...emailDraft }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      toast.success((data as { message?: string }).message ?? "Saved.");
      setEmailBlastOpen(false);
      setSentRefresh((n) => n + 1);
    } else {
      toast.error((data as { error?: string }).error ?? "The email could not be sent. Try again.");
    }
  }



  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Communications"
        description="Announcements, email blasts, and message templates"
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              className="officer-touch"
              onClick={() => setSmsOpen(true)}
              disabled={twilioLive === false}
              title={twilioLive === false ? "Texting is not set up yet" : undefined}
            >
              Text the chapter
            </Button>
            <Button variant="secondary" size="sm" className="officer-touch" icon={<Mail size={14} />} onClick={() => setEmailBlastOpen(true)}>
              Email blast
            </Button>
            {quickPost ? (
              <Button size="sm" className="officer-touch" icon={<Plus size={14} />} onClick={() => { void refreshQuickSheets(); setQuickOpen(true); }}>
                Message the chapter
              </Button>
            ) : (
              <Button size="sm" className="officer-touch" icon={<Plus size={14} />} onClick={() => setComposeOpen(true)}>
                Announcement
              </Button>
            )}
          </div>
        }
      />

      <Tabs
        tabs={[
          { id: "analytics", label: "Analytics" },
          { id: "announcements", label: "Announcements", count: announcements.length },
          { id: "templates", label: "Templates" },
          { id: "schedule", label: "Scheduled" },
          ...(canManageComms ? [{ id: "sent", label: "Sent messages" }] : []),
          { id: "sms", label: "Texts" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "analytics" && orgId && (
        <CommsAnalyticsPanel orgId={orgId} />
      )}

      {tab === "announcements" && (
        <>
          <SearchInput value={query} onChange={setQuery} placeholder="Search announcements..." />
          <AnnouncementFeed
            announcements={announcements}
            loading={loading}
            query={query}
            orgId={orgId ?? undefined}
            canDelete={canManageComms}
            onDeleted={() => orgId && loadAnnouncements(orgId)}
          />
        </>
      )}

      {tab === "templates" && (
        <div className="grid sm:grid-cols-2 gap-3">
          {[
            { name: "Event reminder", body: "Reminder: [Event Name] is tomorrow at [Time] at [Location]. Please RSVP if you haven't yet!" },
            { name: "Payment reminder", body: "Friendly reminder that [Dues Description] of $[Amount] is due by [Date]. Please pay via the Dues tab." },
            { name: "Meeting agenda", body: "Chapter meeting this [Day] at [Time] in [Location].\n\nAgenda:\n1. Officer reports\n2. [Item]\n3. [Item]\n\nSee you there!" },
            { name: "Event recap", body: "Thank you to everyone who came to [Event]! It was an amazing night. Check the app for photos!" },
            { name: "Welcome new members", body: "Please join us in welcoming our new members to the chapter! We're so excited to have you 🎉" },
            { name: "Emergency broadcast", body: "🚨 IMPORTANT CHAPTER UPDATE: [Message]. Please respond immediately and check your email for more details." },
          ].map((template) => (
            <Card key={template.name} padding="sm" className="cursor-pointer hover:border-greek-300 transition-colors" onClick={() => {
              setDraft({ ...draft, body: template.body, title: template.name });
              setComposeOpen(true);
            }}>
              <p className="font-semibold text-sm text-foreground">{template.name}</p>
              <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{template.body}</p>
              <p className="text-xs text-greek-600 mt-2">Use template →</p>
            </Card>
          ))}
        </div>
      )}

      {tab === "schedule" && (
        <ScheduledMessagesPanel
          messages={scheduledMessages as Array<{ id: string; title?: string | null; body: string; channel: string; scheduled_for: string; status: string }>}
          onSchedule={() => setScheduleOpen(true)}
          onCancel={cancelScheduled}
        />
      )}

      {tab === "sent" && orgId && canManageComms && (
        <SentMessagesPanel orgId={orgId} userId={userId ?? null} refreshKey={sentRefresh} />
      )}

      {tab === "sms" && (
        <Card>
          {twilioLive === false && (
            <Alert
              type="warning"
              title="Texting is not set up yet"
              description={TEXTING_OFF}
              className="mb-3"
            />
          )}
          {twilioLive === true && (
            <Alert type="success" title="Texting is set up" description="Texts go to the members you pick who have a phone number on the roster." className="mb-3" />
          )}
          <p className="text-sm text-muted-foreground mb-3">
            Texts are not sent from 9 PM to 9 AM; they wait until morning. A text to the whole chapter needs a second officer to approve it, unless it is an emergency.
            {orgName ? (
              <> Messages are sent as <span className="font-medium text-foreground">{orgName}: your text</span> — edit the chapter name in Settings → Profile.</>
            ) : null}
          </p>
          <Button size="sm" onClick={() => setSmsOpen(true)} disabled={twilioLive === false}>
            Write a text
          </Button>
        </Card>
      )}

      <Modal open={smsOpen} onClose={() => setSmsOpen(false)} title="Text the chapter" footer={
        <>
          <Button variant="secondary" onClick={() => setSmsOpen(false)}>Cancel</Button>
          <Button onClick={sendSmsBlast} disabled={!smsDraft.body.trim() || smsSending || !smsPreview || smsPreview.willReceive === 0}>
            {smsDraft.emergency ? "Send emergency text" : smsPreview?.needsApproval ? "Save for approval" : "Send text"}
          </Button>
        </>
      }>
        <div className="space-y-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium" htmlFor="sms-audience">Who gets it</label>
            <select
              id="sms-audience"
              className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              value={smsDraft.audience}
              onChange={(e) => setSmsDraft({ ...smsDraft, audience: e.target.value })}
            >
              <option value="active">Everyone in the chapter</option>
              {COMMS_AUDIENCES.filter((a) => a.value !== "all").map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
            </select>
          </div>
          <Textarea label="Message" value={smsDraft.body} onChange={(e) => setSmsDraft({ ...smsDraft, body: e.target.value })} placeholder="Chapter meeting tomorrow at 7 PM..." />
          {orgName && smsDraft.body.trim() && (
            <p className="text-xs text-muted-foreground rounded-lg bg-surface-1 p-2">
              Preview: <span className="text-foreground">{orgName}: {smsDraft.body.trim()} Reply STOP to opt out.</span>
            </p>
          )}
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" className="rounded" checked={smsDraft.emergency} onChange={(e) => setSmsDraft({ ...smsDraft, emergency: e.target.checked })} />
            <span className="text-sm">This is an emergency (sends now, skips approval and quiet hours, and is recorded)</span>
          </label>
          {smsPreview ? (
            <Alert
              type={smsPreview.willReceive === 0 ? "warning" : "info"}
              title={`${smsPreview.willReceive} ${smsPreview.willReceive === 1 ? "person" : "people"} will get this text`}
              description={[
                smsPreview.noContact > 0 ? `${smsPreview.noContact} have no phone number on the roster.` : "",
                smsPreview.turnedOff > 0 ? `${smsPreview.turnedOff} turned off texts.` : "",
                smsPreview.optedOut > 0 ? `${smsPreview.optedOut} replied STOP.` : "",
                smsPreview.needsApproval ? "A second officer has to approve a text to the whole chapter." : "",
              ].filter(Boolean).join(" ") || undefined}
            />
          ) : smsPreviewError ? (
            <Alert type="error" title={smsPreviewError} />
          ) : (
            <p className="text-xs text-muted-foreground">Counting who will get it...</p>
          )}
        </div>
      </Modal>

      {orgId && quickPost && (
        <MessageChapterSheet
          key={`${orgId}-${quickSheetRound}`}
          open={quickOpen}
          onClose={() => setQuickOpen(false)}
          orgId={orgId}
          audience={quickSheets?.audience ?? null}
          audienceState={quickRecount === "idle" ? "ready" : quickRecount}
          onRetry={() => { void refreshQuickSheets(); }}
          onRecount={async () => (await refreshQuickSheets({ quiet: true }))?.audience ?? null}
          onMore={(values) => {
            setDraft((d) => ({ ...d, title: values.title, body: values.body, pinned: values.pinned }));
            setQuickOpen(false);
            setQuickSheetRound((n) => n + 1);
            setComposeOpen(true);
          }}
          onPosted={() => {
            toast.success("Announcement posted");
            loadAnnouncements(orgId);
          }}
        />
      )}

      {/* Compose modal */}
      <Modal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        title="Post announcement"
        footer={
          <>
            <Button variant="secondary" onClick={() => setComposeOpen(false)}>Cancel</Button>
            <Button onClick={postAnnouncement} disabled={!draft.title || !draft.body} icon={<Send size={14} />}>Post</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">Title</label>
            <input className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring" placeholder="Announcement title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </div>
          <Textarea label="Message" placeholder="Write your announcement..." value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} className="min-h-[120px]" />
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">Audience</label>
            <select className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring" value={draft.audience} onChange={(e) => setDraft({ ...draft, audience: e.target.value })}>
              {COMMS_AUDIENCES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
            </select>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" className="rounded" checked={draft.pinned} onChange={(e) => setDraft({ ...draft, pinned: e.target.checked })} />
            <span className="text-sm">Pin this announcement</span>
          </label>
          {twilioLive ? (
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" className="rounded" checked={draft.sendSms} onChange={(e) => setDraft({ ...draft, sendSms: e.target.checked })} />
              <span className="text-sm">Also send as a text to members with phone numbers</span>
            </label>
          ) : twilioLive === false ? (
            <p className="text-sm text-muted-foreground">{TEXTING_OFF}</p>
          ) : null}
        </div>
      </Modal>

      <Modal open={scheduleOpen} onClose={() => setScheduleOpen(false)} title="Schedule message" footer={<><Button variant="secondary" onClick={() => setScheduleOpen(false)}>Cancel</Button><Button onClick={scheduleMessage} disabled={!scheduleDraft.body || !scheduleDraft.scheduledFor}>Schedule</Button></>}>
        <div className="space-y-3">
          <select className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" value={scheduleDraft.channel} onChange={(e) => setScheduleDraft({ ...scheduleDraft, channel: e.target.value })}>
            <option value="announcement">In-app announcement</option>
            <option value="email">Email blast</option>
            <option value="sms" disabled={twilioLive === false}>Text message</option>
          </select>
          {scheduleDraft.channel === "sms" && twilioLive === false && (
            <Alert type="warning" title="Texting is not set up yet" description={TEXTING_OFF} />
          )}
          <input className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" placeholder="Title / subject" value={scheduleDraft.title} onChange={(e) => setScheduleDraft({ ...scheduleDraft, title: e.target.value })} />
          <Textarea placeholder="Message body..." value={scheduleDraft.body} onChange={(e) => setScheduleDraft({ ...scheduleDraft, body: e.target.value })} />
          <select className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" value={scheduleDraft.audience} onChange={(e) => setScheduleDraft({ ...scheduleDraft, audience: e.target.value })}>
            {COMMS_AUDIENCES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </select>
          <input type="datetime-local" className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" value={scheduleDraft.scheduledFor} onChange={(e) => setScheduleDraft({ ...scheduleDraft, scheduledFor: e.target.value })} />
        </div>
      </Modal>

      {resendLive === false && (
        <Alert
          type="info"
          title="Email is not set up yet"
          description={`${EMAIL_OFF} Email blasts are saved as announcements in the meantime.`}
        />
      )}

      {/* Email blast modal */}
      <Modal
        open={emailBlastOpen}
        onClose={() => setEmailBlastOpen(false)}
        title="Send email blast"
        description="Compose a bulk email to your selected audience."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEmailBlastOpen(false)}>Cancel</Button>
            <Button onClick={sendEmailBlast} disabled={!emailDraft.subject || !emailDraft.body} icon={<Mail size={14} />}>Send email blast</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">Subject line</label>
            <input className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring" placeholder="Chapter update - Spring Formal" value={emailDraft.subject} onChange={(e) => setEmailDraft({ ...emailDraft, subject: e.target.value })} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">Audience</label>
            <select className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring" value={emailDraft.audience} onChange={(e) => setEmailDraft({ ...emailDraft, audience: e.target.value })}>
              {COMMS_AUDIENCES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
            </select>
          </div>
          <Textarea label="Email body" placeholder="Write your email..." value={emailDraft.body} onChange={(e) => setEmailDraft({ ...emailDraft, body: e.target.value })} className="min-h-[180px]" />
          <Alert
            type="info"
            title={resendLive ? "This will send real email" : "Email is not set up yet"}
            description={
              resendLive
                ? "It goes to everyone in the audience you pick."
                : `${EMAIL_OFF} This saves an announcement only.`
            }
          />
        </div>
      </Modal>
    </div>
  );
}
