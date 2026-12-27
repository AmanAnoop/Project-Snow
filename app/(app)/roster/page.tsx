"use client";

import { memberJoinUrl } from "@/lib/invite-links";
import { useState, useEffect, useCallback, useRef } from "react";
import Papa from "papaparse";
import { UserPlus } from "lucide-react";
import toast from "react-hot-toast";
import {
  ActionMenu, Button, EmptyState, ErrorState, Input, Modal,
  PageHeader, SearchInput, Tabs, Textarea,
  useConfirm,
} from "@/components/ui";
import { downloadCsv } from "@/lib/utils";
import { can } from "@/lib/permissions";
import { usePermissions } from "@/hooks/use-permissions";
import type { MemberProfile } from "@/types";
import { MemberTable } from "@/components/roster/member-table";
import { SportsEligibilitySummary } from "@/components/roster/sports-eligibility-summary";
import { RosterImportDialog } from "@/components/roster/roster-import-dialog";
import { summarizePlan, type ImportPlan } from "@/components/roster/roster-import-plan";
import { useRouter, useSearchParams } from "next/navigation";
import { clearLastImport, describeImport, readLastImport, saveLastImport, type LastImport } from "@/components/roster/last-import";
import { isSportsOrg } from "@/lib/utils";
import { useOrg } from "@/hooks/use-org";
import { useQuickSheets } from "@/hooks/use-quick-sheets";
import { AddMemberSheet } from "@/components/members/add-member-sheet";

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "new_member", label: "New member" },
  { value: "inactive", label: "Inactive" },
  { value: "alumni", label: "Alumni" },
  { value: "advisor", label: "Advisor" },
  { value: "suspended", label: "Suspended" },
];

const PAYMENT_OPTIONS = [
  { value: "", label: "All dues" },
  { value: "current", label: "Paid up" },
  { value: "overdue", label: "Overdue" },
];

export default function RosterPage() {
  const { orgId, userId, orgType, orgTimeZone, role: myRole, loading: orgLoading } = useOrg();
  // Behind short_menu: one sheet to add a member (#280).
  const { access: quickSheets } = useQuickSheets(orgId);
  const quickInvite = quickSheets?.canInvite === true;
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [invitedMembers, setInvitedMembers] = useState<MemberProfile[]>([]);
  const [rosterTab, setRosterTab] = useState<"roster" | "invited">("roster");
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [massInviteOpen, setMassInviteOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [invitePhone, setInvitePhone] = useState("");
  const [bulkEmails, setBulkEmails] = useState("");
  const [sendInviteSms, setSendInviteSms] = useState(false);
  const [twilioLive, setTwilioLive] = useState<boolean | null>(null);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importRows, setImportRows] = useState<Array<Record<string, unknown>> | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPlan | null>(null);
  const [lastImport, setLastImport] = useState<LastImport | null>(null);
  const [undoing, setUndoing] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const confirm = useConfirm();
  const router = useRouter();
  // Home's "Import members" link asks for the import buttons in plain sight.
  const showImport = useSearchParams().get("import") === "1";

  const loadMembers = useCallback(async (oid: string) => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const [rosterRes, invitedRes] = await Promise.all([
        fetch(`/api/members?org_id=${encodeURIComponent(oid)}&scope=roster&include_payments=1`),
        fetch(`/api/members?org_id=${encodeURIComponent(oid)}&scope=invited`),
      ]);
      if (rosterRes.ok) {
        setMembers((await rosterRes.json()) as MemberProfile[]);
      } else {
        setLoadFailed(true);
      }
      if (invitedRes.ok) {
        setInvitedMembers((await invitedRes.json()) as MemberProfile[]);
      }
    } catch {
      setLoadFailed(true);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (orgLoading) return;
    if (orgId) loadMembers(orgId);
    else setLoading(false);
  }, [orgId, orgLoading, loadMembers]);

  useEffect(() => {
    fetch("/api/integrations/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const twilio = data?.integrations?.find((i: { id: string }) => i.id === "twilio");
        setTwilioLive(Boolean(twilio?.live));
      })
      .catch(() => setTwilioLive(false));
  }, []);

  useEffect(() => {
    if (!orgId) return;
    fetch(`/api/org/settings?org_id=${encodeURIComponent(orgId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        setInviteCode(data?.org?.invite_code ? String(data.org.invite_code) : null);
      });
  }, [orgId]);

  const showPayment = can(myRole, "view_payments") || can(myRole, "manage_payments");
  const permissions = usePermissions();
  const canEditRoster = !permissions.loading && permissions.can("edit_roster");

  // Offer undo for this officer's last import on this device, even after leaving the page.
  useEffect(() => {
    setLastImport(userId && orgId ? readLastImport(userId, orgId) : null);
  }, [userId, orgId]);

  const filtered = members.filter((m) => {
    const q = query.toLowerCase();
    const matchesQuery =
      !q ||
      m.full_name.toLowerCase().includes(q) ||
      m.email.toLowerCase().includes(q) ||
      (m.major ?? "").toLowerCase().includes(q) ||
      m.role.toLowerCase().includes(q);
    const matchesStatus = !statusFilter || m.membership_status === statusFilter;
    const matchesPayment = !paymentFilter || m.payment_status === paymentFilter;
    return matchesQuery && matchesStatus && matchesPayment;
  });

  function exportRoster() {
    downloadCsv("roster.csv", filtered.map((m) => ({
      Name: m.full_name,
      "Preferred Name": m.preferred_name ?? "",
      Email: m.email,
      Phone: m.phone ?? "",
      Role: m.role,
      Status: m.membership_status,
      "Class Year": m.class_year ?? "",
      Major: m.major ?? "",
      Hometown: m.hometown ?? "",
      "Payment Status": showPayment ? m.payment_status : "restricted",
      "Attendance %": m.attendance_rate,
    })));
  }

  // Step 1: read the file and ask the server what would change. Nothing is
  // saved until the officer confirms in the dialog.
  async function handleCsvImport(file: File) {
    if (!orgId) return;
    setImporting(true);
    Papa.parse<Record<string, unknown>>(file, {
      header: true,
      skipEmptyLines: true,
      complete: async (results) => {
        const rows = results.data;
        const res = await fetch("/api/members/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orgId, rows, commit: false }),
        });
        setImporting(false);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error((data as { error?: string }).error ?? "Could not read this file.");
          return;
        }
        setImportRows(rows);
        setImportPreview(data as ImportPlan);
      },
      error: () => { setImporting(false); toast.error("Could not read this file. Save it as a CSV and try again."); },
    });
  }

  function closeImport() {
    setImportRows(null);
    setImportPreview(null);
  }

  function handleImported(plan: ImportPlan) {
    closeImport();
    const made = plan.batch_id
      ? { batchId: plan.batch_id, at: new Date().toISOString(), added: (plan.counts.add ?? 0) + (plan.counts.restore ?? 0) }
      : null;
    setLastImport(made);
    if (made && userId && orgId) saveLastImport(userId, orgId, made);
    toast.success(summarizePlan(plan));
    if (orgId) loadMembers(orgId);
  }

  async function undoLastImport() {
    if (!lastImport || !orgId || !userId) return;
    const undone = lastImport;
    if (!(await confirm({
      title: "Undo this import?",
      description: describeImport(undone, orgTimeZone ?? undefined),
      confirmLabel: "Undo import",
      danger: true,
    }))) return;
    const forget = () => {
      // A newer import made meanwhile is still offered.
      setLastImport((now) => (now?.batchId === undone.batchId ? null : now));
      clearLastImport(userId, orgId, undone.batchId);
    };
    setUndoing(true);
    const res = await fetch("/api/members/import/undo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ batchId: undone.batchId }),
    }).catch(() => null);
    setUndoing(false);
    if (!res) {
      toast.error("Couldn't reach the server. Check your connection and try again.");
      return;
    }
    const data = await res.json().catch(() => ({})) as { error?: string; undone?: number; kept?: number; gone?: boolean };
    if (!res.ok) {
      // Undone elsewhere or too old: stop offering it on this device.
      if (data.gone) forget();
      toast.error(data.error ?? "Could not undo the import.");
      return;
    }
    forget();
    toast.success(
      data.kept
        ? `Took ${data.undone ?? 0} people back off the roster. ${data.kept} stayed because they already joined or were edited.`
        : `Took ${data.undone ?? 0} people back off the roster.`,
    );
    loadMembers(orgId);
  }

  function parseBulkInviteLines(raw: string): Array<{ email: string; phone?: string }> {
    return [...new Set(raw.split("\n").map((line) => line.trim()).filter(Boolean))].map((line) => {
      const parts = line.split(/[,;\t]/).map((p) => p.trim()).filter(Boolean);
      const email = parts.find((p) => p.includes("@")) ?? "";
      const phone = parts.find((p) => !p.includes("@") && /[\d+()]/.test(p));
      return { email, phone };
    }).filter((row) => row.email);
  }

  async function sendInvite(email?: string, emails?: string[], phone?: string, phones?: string[]) {
    if (!orgId) return;
    setInviting(true);
    const res = await fetch("/api/members/invite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        email,
        emails,
        phone,
        phones,
        role: isSportsOrg(orgType) ? "player" : "general_member",
        sendSms: sendInviteSms,
      }),
    });
    setInviting(false);
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      toast.success((data as { message?: string }).message ?? "Invites sent");
      setInviteOpen(false);
      setMassInviteOpen(false);
      setInviteEmail("");
      setInvitePhone("");
      setBulkEmails("");
      setSendInviteSms(false);
      loadMembers(orgId);
    } else {
      toast.error((data as { error?: string }).error ?? "Failed to send invite");
    }
  }

  async function copyInviteLink() {
    if (!inviteCode) return;
    const link = memberJoinUrl(window.location.origin, inviteCode);
    await navigator.clipboard.writeText(link);
    toast.success("Invite link copied");
  }

  return (
    <div className="ds-page-stack">
      <PageHeader
        title={isSportsOrg(orgType) ? "Team" : "Members"}
        description={loading || loadFailed ? undefined : `${members.length} ${members.length === 1 ? "member" : "members"}${invitedMembers.length ? ` · ${invitedMembers.length} invited` : ""}`}
        action={canEditRoster ? (
          <div className="flex gap-2 flex-wrap">
            <input ref={importRef} type="file" accept=".csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleCsvImport(f); e.target.value = ""; }} />
            {showImport && (
              <>
                <Button size="sm" variant="secondary" loading={importing} onClick={() => importRef.current?.click()}>
                  Import from CSV
                </Button>
                {lastImport && (
                  <Button size="sm" variant="secondary" loading={undoing} onClick={undoLastImport}>
                    Undo last import
                  </Button>
                )}
              </>
            )}
            {quickInvite ? (
              <Button size="sm" icon={<UserPlus size={14} />} onClick={() => setAddOpen(true)}>
                {isSportsOrg(orgType) ? "Add a player" : "Add a member"}
              </Button>
            ) : (
              <Button size="sm" icon={<UserPlus size={14} />} onClick={() => setMassInviteOpen(true)}>
                Invite members
              </Button>
            )}
            <ActionMenu
              label="More"
              variant="secondary"
              items={[
                quickInvite
                  ? { label: "Invite several people", onClick: () => setMassInviteOpen(true) }
                  : { label: "Invite one person", onClick: () => setInviteOpen(true) },
                { label: "Join night QR code", onClick: () => router.push("/roster/join-night") },
                { label: importing ? "Reading the file…" : "Import from CSV", onClick: () => importRef.current?.click(), disabled: importing },
                ...(lastImport ? [{ label: undoing ? "Undoing…" : "Undo last import", onClick: undoLastImport, disabled: undoing }] : []),
                { label: "Export roster (CSV)", onClick: exportRoster },
              ]}
            />
          </div>
        ) : undefined
        }
      />

      {orgId && isSportsOrg(orgType) && <SportsEligibilitySummary orgId={orgId} />}

      {loadFailed ? (
        <ErrorState title="Could not load the roster" description="Check your connection and try again." onRetry={() => orgId && loadMembers(orgId)} />
      ) : (
        <>
          {canEditRoster && (
            <Tabs
              tabs={[
                { id: "roster", label: "Roster", count: loading ? undefined : members.length },
                { id: "invited", label: "Invited", count: loading ? undefined : invitedMembers.length },
              ]}
              active={rosterTab}
              onChange={(id) => setRosterTab(id as "roster" | "invited")}
            />
          )}

          {rosterTab === "roster" && (
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                value={query}
                onChange={setQuery}
                placeholder="Search by name, email or major"
                className="flex-1 basis-full sm:min-w-[200px] sm:basis-0"
              />
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="ds-input ds-select h-10 min-h-10 flex-1 text-sm sm:w-auto sm:flex-none"
              >
                {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              {showPayment && (
                <select
                  aria-label="Filter by dues"
                  value={paymentFilter}
                  onChange={(e) => setPaymentFilter(e.target.value)}
                  className="ds-input ds-select h-10 min-h-10 flex-1 text-sm sm:w-auto sm:flex-none"
                >
                  {PAYMENT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              )}
            </div>
          )}

          {rosterTab === "invited" ? (
            !loading && invitedMembers.length === 0 ? (
              <EmptyState
                title="Nobody is waiting on an invite"
                description="People you invite show here until they join."
                action={canEditRoster ? <Button size="sm" variant="secondary" onClick={() => setMassInviteOpen(true)}>Invite members</Button> : undefined}
              />
            ) : (
              <MemberTable members={invitedMembers} loading={loading} showPayment={false} showInviteMeta />
            )
          ) : !loading && members.length === 0 ? (
            <EmptyState
              title="No members yet"
              description="Share your invite link and they will show up here as they join."
              action={canEditRoster ? <Button size="sm" variant="secondary" onClick={() => setMassInviteOpen(true)}>Invite members</Button> : undefined}
            />
          ) : !loading && filtered.length === 0 ? (
            <EmptyState
              title="Nobody matches those filters"
              action={<Button size="sm" variant="secondary" onClick={() => { setQuery(""); setStatusFilter(""); setPaymentFilter(""); }}>Clear filters</Button>}
            />
          ) : (
            <MemberTable members={filtered} loading={loading} showPayment={showPayment} showDuesDetail={showPayment} />
          )}
        </>
      )}

      {orgId && (
        <RosterImportDialog
          orgId={orgId}
          rows={importRows}
          preview={importPreview}
          onClose={closeImport}
          onImported={handleImported}
        />
      )}

      {orgId && quickInvite && (
        <AddMemberSheet
          key={orgId}
          open={addOpen}
          onClose={() => setAddOpen(false)}
          orgId={orgId}
          role={isSportsOrg(orgType) ? "player" : "general_member"}
          canText={twilioLive === true}
          onInvited={(message) => {
            toast.success(message);
            loadMembers(orgId);
          }}
        />
      )}

      {/* Invite modal */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite member"
        description="An invite link will be sent to their email."
        footer={
          <>
            <Button variant="secondary" onClick={() => setInviteOpen(false)}>Cancel</Button>
            <Button
              onClick={() => sendInvite(inviteEmail, undefined, invitePhone || undefined)}
              disabled={!inviteEmail}
              loading={inviting}
            >
              Send invite
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            label="Email address"
            type="email"
            placeholder="member@university.edu"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
          />
          <Input
            label="Phone (optional — for SMS invite)"
            type="tel"
            placeholder="+1 (555) 000-0000"
            value={invitePhone}
            onChange={(e) => setInvitePhone(e.target.value)}
          />
          <p className="type-small" style={{ color: "var(--color-text-tertiary)" }}>
            They join as a member. To give someone a seat, invite them from Settings.
          </p>
          {twilioLive === false && (
            <p className="type-small" style={{ color: "var(--color-text-tertiary)" }}>
              Configure Twilio in Settings → Integrations to text invite links.
            </p>
          )}
          {twilioLive && (
            <label className="type-small flex items-center gap-2">
              <input
                type="checkbox"
                checked={sendInviteSms}
                onChange={(e) => setSendInviteSms(e.target.checked)}
                disabled={!invitePhone.trim()}
              />
              Also text invite link via Twilio
            </label>
          )}
        </div>
      </Modal>

      <Modal
        open={massInviteOpen}
        onClose={() => setMassInviteOpen(false)}
        title="Invite members"
        description="Share your chapter link or paste multiple emails at once."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMassInviteOpen(false)}>Cancel</Button>
            <Button
              loading={inviting}
              disabled={parseBulkInviteLines(bulkEmails).length === 0}
              onClick={() => {
                const rows = parseBulkInviteLines(bulkEmails);
                sendInvite(
                  undefined,
                  rows.map((r) => r.email),
                  undefined,
                  rows.map((r) => r.phone).filter((p): p is string => Boolean(p)),
                );
              }}
            >
              Send invites
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {inviteCode && (
            <div className="space-y-2 border-b border-border pb-4">
              <p className="text-sm font-medium text-foreground">Member invite link</p>
              <p className="text-xs text-muted">Anyone who opens this link and signs up joins your roster.</p>
              <p className="break-all font-mono text-xs text-muted">{memberJoinUrl(typeof window !== "undefined" ? window.location.origin : "", inviteCode)}</p>
              <div className="flex gap-2 flex-wrap">
                <Button size="sm" variant="secondary" onClick={copyInviteLink}>Copy link</Button>
                <Button size="sm" variant="secondary" onClick={async () => {
                  await navigator.clipboard.writeText(inviteCode);
                  toast.success("Invite code copied");
                }}>Copy code {inviteCode}</Button>
              </div>
            </div>
          )}
          <Textarea
            label="Paste emails"
            rows={6}
            placeholder={"email@school.edu, +15551234567\nor one email per line (add a phone after a comma to text them)"}
            value={bulkEmails}
            onChange={(e) => setBulkEmails(e.target.value)}
            hint={`${parseBulkInviteLines(bulkEmails).length} valid ${parseBulkInviteLines(bulkEmails).length === 1 ? "address" : "addresses"}`}
          />
          {twilioLive && (
            <label className="type-small flex items-center gap-2">
              <input
                type="checkbox"
                checked={sendInviteSms}
                onChange={(e) => setSendInviteSms(e.target.checked)}
              />
              Text invite link via Twilio when phone numbers are included
            </label>
          )}
        </div>
      </Modal>
    </div>
  );
}
