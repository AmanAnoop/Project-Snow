"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { MessageSquare, Plus, User } from "lucide-react";
import toast from "react-hot-toast";
import { TextConsent } from "@/components/pnm/text-consent";
import { textConsentOf } from "@/lib/pnm-text-consent";
import { mutate, toastResponseError } from "@/lib/client/mutate";
import { useOrg } from "@/hooks/use-org";
import { usePermissions } from "@/hooks/use-permissions";
import {
  Avatar, Badge, Button, Card, EmptyState, Modal,
  CardHeader, Input, PageHeader, SearchInput, StatCard, Tabs,
} from "@/components/ui";
import { formatInZone } from "@/lib/datetime";
import type { PnmLead } from "@/types";
import {
  PNM_STAGES, STAGE_COLOR, STAGE_LABEL, recruitmentNumbers, stageOf, type PnmStage,
} from "@/lib/recruitment";
import { BidVotesPanel } from "@/components/pnm/bid-votes-panel";
import { QuickAddSheet } from "@/components/pnm/quick-add-sheet";
import type { PnmAttendance } from "@/app/api/pnm/attendance/route";
import { PnmVotingPanel } from "@/components/pnm/voting-panel";
import { ProfileEnrichmentPanel } from "@/components/pnm/profile-enrichment-panel";
import { RushMatchPanel } from "@/components/pnm/rush-match-panel";
import { RelationshipGraphPanel } from "@/components/pnm/relationship-graph-panel";
import { RecruitmentLinksPanel } from "@/components/pnm/recruitment-links-panel";
import { RecruitmentAnalyticsPanel } from "@/components/pnm/recruitment-analytics-panel";
import { PnmLeadAutofillFields } from "@/components/pnm/pnm-lead-autofill-fields";
import { PnmEventsTab } from "@/components/pnm/pnm-events-tab";
import { PnmConnectionsTab } from "@/components/pnm/pnm-connections-tab";

/** Roles that see the recruitment CRM. Everyone else only sees bid votes, unless a seat lets them manage recruitment. */
const NON_OFFICER_ROLES = new Set(["general_member", "alumni", "parent", "player", "university_admin", "campus_rec_admin"]);

export default function PnmPage() {
  const { orgId, orgName, role, orgTimeZone, loading: orgLoading } = useOrg();
  const { can } = usePermissions();
  if (!orgLoading && NON_OFFICER_ROLES.has(role) && !can("manage_recruitment")) {
    return (
      <div className="ds-page-stack">
        <PageHeader title="Bid votes" description="Vote on potential new members. Your vote is private to you." />
        {orgId && <BidVotesPanel orgId={orgId} timeZone={orgTimeZone} leads={[]} />}
      </div>
    );
  }
  return <RecruitmentCrm orgId={orgId} orgName={orgName} orgTimeZone={orgTimeZone} />;
}

function RecruitmentCrm({ orgId, orgName, orgTimeZone }: { orgId: string | null; orgName: string; orgTimeZone: string }) {
  const [leads, setLeads] = useState<PnmLead[]>([]);
  const [query, setQuery] = useState("");
  const [stageFilter, setStageFilter] = useState<string>("all");
  const [tab, setTab] = useState("pipeline");
  const [addOpen, setAddOpen] = useState(false);
  const [quickOn, setQuickOn] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  /** One key for the recruit in the full form, so a retry can't add them twice. */
  const fullKey = useRef<string | null>(null);
  const [savingLead, setSavingLead] = useState(false);
  /** No reply came: the form stays as it is until a retry settles it. */
  const [leadUnsure, setLeadUnsure] = useState(false);
  /** A new number clears the quick sheet. */
  const [quickDraft, setQuickDraft] = useState(0);
  const [textOpen, setTextOpen] = useState(false);
  const [textBody, setTextBody] = useState("");
  const [selectedLeads, setSelectedLeads] = useState<string[]>([]);
  const [matcherPnmId, setMatcherPnmId] = useState<string | null>(null);
  const [enrichKey, setEnrichKey] = useState(0);
  const [joinSlug, setJoinSlug] = useState<string | null>(null);
  const [chapterMembers, setChapterMembers] = useState<Array<{ id: string; full_name: string; profile_photo_url?: string | null }>>([]);
  const [universityId, setUniversityId] = useState<string | null>(null);
  const [attendance, setAttendance] = useState<PnmAttendance | null>(null);

  const [newLead, setNewLead] = useState({
    fullName: "", email: "", phone: "", instagramHandle: "",
    classYear: "", major: "", hometown: "", referralSource: "",
    activeMemberConnections: [] as string[],
    communicationConsent: false,
  });

  const loadLeads = useCallback(async (oid: string) => {
    const res = await fetch(`/api/pnm?org_id=${encodeURIComponent(oid)}`);
    if (res.ok) setLeads((await res.json()) as PnmLead[]);
    const att = await fetch(`/api/pnm/attendance?org_id=${encodeURIComponent(oid)}`);
    if (att.ok) setAttendance((await att.json()) as PnmAttendance);
  }, []);

  useEffect(() => {
    if (!orgId) return;
    loadLeads(orgId);
    (async () => {
      const quick = await fetch(`/api/pnm/quick-add?org_id=${encodeURIComponent(orgId)}`);
      setQuickOn(quick.ok && (await quick.json().catch(() => null))?.on === true);
      const orgRes = await fetch(`/api/org/settings?org_id=${encodeURIComponent(orgId)}`);
      if (orgRes.ok) {
        const { org } = await orgRes.json();
        setJoinSlug(String(org?.join_slug ?? org?.invite_code ?? "") || null);
        const settings = (org?.settings ?? {}) as Record<string, unknown>;
        setUniversityId(typeof settings.university_id === "string" ? settings.university_id : null);
      }
      const memRes = await fetch(`/api/members?org_id=${encodeURIComponent(orgId)}&scope=roster`);
      if (memRes.ok) {
        const mems = (await memRes.json()) as Array<{ id: string; full_name: string; membership_status: string }>;
        setChapterMembers(
          mems.filter((m) => m.membership_status === "active" || m.membership_status === "new_member").map((m) => ({
            id: m.id,
            full_name: m.full_name,
            profile_photo_url: (m as { profile_photo_url?: string }).profile_photo_url ?? null,
          })),
        );
      }
    })();
  }, [orgId, loadLeads]);

  const filtered = leads.filter((l) => {
    const q = query.toLowerCase();
    const matchesQuery = !q || l.full_name.toLowerCase().includes(q) || (l.email ?? "").toLowerCase().includes(q) || (l.major ?? "").toLowerCase().includes(q);
    const matchesStage = stageFilter === "all" || stageOf(l) === stageFilter;
    return matchesQuery && matchesStage;
  });

  const byStage = PNM_STAGES.map((stage) => ({
    stage,
    leads: filtered.filter((l) => stageOf(l) === stage),
  }));
  const numbers = recruitmentNumbers(leads);

  async function addLead() {
    if (!orgId || !newLead.fullName || savingLead) return;
    setSavingLead(true);
    const res = await fetch("/api/pnm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        clientKey: (fullKey.current ??= crypto.randomUUID()),
        finish: true,
        fullName: newLead.fullName,
        email: newLead.email,
        phone: newLead.phone,
        instagramHandle: newLead.instagramHandle,
        classYear: newLead.classYear,
        major: newLead.major,
        hometown: newLead.hometown,
        referralSource: newLead.referralSource,
        activeMemberConnection: newLead.activeMemberConnections.join(", "),
        communicationConsent: newLead.communicationConsent,
        consentSource: newLead.communicationConsent ? "manual_entry" : null,
      }),
    }).catch(() => null);
    setSavingLead(false);
    if (!res?.ok) {
      const lost = !res || res.status >= 500;
      if (!lost) fullKey.current = null;
      setLeadUnsure(lost);
      toast.error((await res?.json().catch(() => null))?.error ?? "No reply. Save again to check; it won't be added twice.");
      return;
    }
    fullKey.current = null;
    setLeadUnsure(false);
    toast.success("Recruit added");
    setAddOpen(false);
    setQuickDraft((n) => n + 1);
    setNewLead({ fullName: "", email: "", phone: "", instagramHandle: "", classYear: "", major: "", hometown: "", referralSource: "", activeMemberConnections: [], communicationConsent: false });
    loadLeads(orgId);
  }

  async function moveStage(id: string, stage: PnmStage) {
    if (!orgId) return;
    const r = await mutate<{ stage?: string; status?: PnmLead["status"] }>(
      "/api/pnm/stage",
      { method: "PATCH", body: { orgId, pnmId: id, stage } },
      { success: `Moved to ${STAGE_LABEL[stage]}`, failure: "Couldn't move this recruit" },
    );
    if (r.ok) {
      setLeads((prev) => prev.map((l) => l.id === id ? { ...l, stage, status: r.data.status ?? l.status } : l));
    }
  }

  async function sendMassText() {
    const opted = leads.filter(
      (l) => selectedLeads.includes(l.id) && textConsentOf(l) === "yes",
    );
    if (opted.length === 0) {
      toast.error("No opted-in leads selected with valid phone numbers");
      return;
    }
    const res = await fetch("/api/twilio/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, recipients: opted.map((l) => ({ phone: l.phone!, name: l.full_name })), body: textBody }),
    });
    if (res.ok) {
      toast.success(`Texts queued for ${opted.length} leads`);
      setTextOpen(false);
      setTextBody("");
      setSelectedLeads([]);
    } else void toastResponseError(res, "Failed to send texts");
  }

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Recruitment"
        description={`${leads.length} ${leads.length === 1 ? "recruit" : "recruits"} (potential new members, or PNMs) · ${leads.filter((l) => textConsentOf(l) === "yes").length} agreed to texts`}
        action={
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              icon={<MessageSquare size={14} />}
              onClick={() => setTextOpen(true)}
              disabled={leads.filter((l) => textConsentOf(l) === "yes").length === 0}
            >
              Mass text
            </Button>
            <Button size="sm" icon={<Plus size={14} />} onClick={() => (quickOn && !leadUnsure ? setQuickOpen(true) : setAddOpen(true))}>
              Add recruit
            </Button>
          </div>
        }
      />

      <Card padding="sm">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-5" aria-label="Recruitment numbers">
          <StatCard title="Leads" value={numbers.leads} />
          <StatCard title="Met" value={numbers.met} />
          <StatCard title="Bids out" value={numbers.bidsOut} delta={numbers.bidsPending > 0 ? `${numbers.bidsPending} waiting for an answer` : undefined} />
          <StatCard title="Accepted" value={numbers.accepted} accent />
          <StatCard
            title="Acceptance rate"
            value={numbers.acceptanceRate === null ? "—" : `${numbers.acceptanceRate}%`}
            delta={numbers.bidsOut > 0 ? `${numbers.accepted} of ${numbers.bidsOut} bids` : "No bids out yet"}
          />
        </div>
      </Card>

      <Tabs
        tabs={[
          { id: "pipeline", label: "Pipeline", count: leads.length },
          { id: "bids", label: "Bid votes" },
          { id: "list", label: "List view" },
          { id: "analytics", label: "Analytics" },
          { id: "matcher", label: "Rush matcher" },
          { id: "connections", label: "Connections" },
          { id: "recruitment", label: "Recruitment links" },
          { id: "voting", label: "Evaluations" },
          { id: "events", label: "Events" },
        ]}
        active={tab}
        onChange={setTab}
      />

      <div className="flex gap-3 flex-wrap">
        <SearchInput value={query} onChange={setQuery} placeholder="Search recruits..." className="flex-1 min-w-[200px]" />
        <select
          value={stageFilter}
          onChange={(e) => setStageFilter(e.target.value)}
          aria-label="Filter by stage"
          className="min-h-11 h-9 rounded-lg border border-border bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
        >
          <option value="all">All stages</option>
          {PNM_STAGES.map((s) => (
            <option key={s} value={s}>{STAGE_LABEL[s]}</option>
          ))}
        </select>
      </div>

      {tab === "pipeline" && (
        <div className="flex gap-3 overflow-x-auto pb-4 -mx-4 px-4 scrollbar-hide">
          {byStage.map(({ stage, leads: stageLeads }) => (
            <div key={stage} className="flex-shrink-0 w-56">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {STAGE_LABEL[stage]}
                </span>
                <Badge label={String(stageLeads.length)} color={STAGE_COLOR[stage]} />
              </div>
              <div className="space-y-2">
                {stageLeads.map((lead) => (
                  <Card key={lead.id} padding="sm" className="hover:border-greek-300 transition-colors">
                    <div className="flex items-center gap-2">
                      <Avatar name={lead.full_name} size="sm" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-foreground truncate">{lead.full_name}</p>
                        <p className="text-xs text-muted-foreground truncate">{lead.major ?? lead.class_year ?? "—"}</p>
                      </div>
                    </div>
                    {lead.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {lead.tags.slice(0, 3).map((tag) => (
                          <span key={tag} className="text-[10px] bg-surface-2 rounded px-1.5 py-0.5 text-muted-foreground">{tag}</span>
                        ))}
                      </div>
                    )}
                    <p className="mt-1 text-[10px] text-muted-foreground" title={(attendance?.events[lead.id] ?? []).filter((e) => e.checkedIn).map((e) => e.title).join(", ") || undefined}>
                      {attendance?.attended[lead.id] ?? 0} event{(attendance?.attended[lead.id] ?? 0) === 1 ? "" : "s"} attended
                      {(attendance?.invited[lead.id] ?? 0) > 0 ? ` · ${attendance?.invited[lead.id]} invited` : ""}
                    </p>
                    {textConsentOf(lead) === "yes" && (
                      <div className="mt-1 flex items-center gap-1 text-[10px] text-success">
                        <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
                        SMS opt-in
                      </div>
                    )}
                    <select
                      className="min-h-11 mt-2 w-full text-xs border border-border rounded px-1.5 py-1 bg-background focus:outline-none focus:ring-2 focus:ring-ring"
                      value={stageOf(lead)}
                      aria-label={`Stage for ${lead.full_name}`}
                      onChange={(e) => moveStage(lead.id, e.target.value as PnmStage)}
                    >
                      {PNM_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
                    </select>
                  </Card>
                ))}
                {stageLeads.length === 0 && (
                  <div className="border-2 border-dashed border-border rounded-lg p-3 text-center text-xs text-muted-foreground">
                    Empty
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "list" && (
        <Card padding="none">
          <div className="divide-y divide-border">
            {filtered.length === 0 ? (
              <EmptyState
                className="py-8"
                icon={<User size={20} />}
                title="No recruits found"
                action={<Button size="sm" icon={<Plus size={14} />} onClick={() => setAddOpen(true)}>Add recruit</Button>}
              />
            ) : filtered.map((lead) => (
              <div key={lead.id} className="flex items-center gap-3 p-4 hover:bg-surface-1 transition-colors">
                <input
                  type="checkbox"
                  checked={selectedLeads.includes(lead.id)}
                  onChange={(e) => setSelectedLeads((prev) => e.target.checked ? [...prev, lead.id] : prev.filter((id) => id !== lead.id))}
                  className="rounded"
                  aria-label={`Select ${lead.full_name}`}
                />
                <Avatar name={lead.full_name} size="sm" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-medium text-foreground">{lead.full_name}</p>
                    <Badge label={STAGE_LABEL[stageOf(lead)]} color={STAGE_COLOR[stageOf(lead)]} />
                    {textConsentOf(lead) === "yes" && (
                      <Badge label="SMS opt-in" color="green" dot />
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {[lead.major, lead.class_year, lead.hometown].filter(Boolean).join(" · ")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {attendance?.attended[lead.id] ?? 0} event{(attendance?.attended[lead.id] ?? 0) === 1 ? "" : "s"} attended
                  </p>
                  <TextConsent lead={lead} timeZone={orgTimeZone} onChange={(next) => setLeads((prev) => prev.map((l) => (l.id === next.id ? next : l)))} />
                  {lead.referral_source && (
                    <p className="text-xs text-muted-foreground">
                      Referred by: {lead.referral_source}
                    </p>
                  )}
                </div>
                <div className="text-right text-xs text-muted-foreground flex-shrink-0">
                  {formatInZone(lead.created_at, "date", orgTimeZone)}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {tab === "analytics" && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {PNM_STAGES.map((stage) => {
            const count = numbers.byStage[stage];
            const pct = leads.length > 0 ? Math.round((count / leads.length) * 100) : 0;
            return (
              <Card key={stage} padding="sm">
                <div className="flex justify-between items-start">
                  <p className="text-sm font-medium">{STAGE_LABEL[stage]}</p>
                  <Badge label={String(count)} color={STAGE_COLOR[stage]} />
                </div>
                <div className="mt-2 h-2 rounded-full bg-surface-2">
                  <div className="h-full rounded-full bg-greek-500" style={{ width: `${pct}%` }} />
                </div>
                <p className="text-xs text-muted-foreground mt-1">{pct}% of pipeline</p>
              </Card>
            );
          })}
        </div>
      )}

      {/* Add PNM modal */}
      {orgId && (
        <QuickAddSheet
          key={quickDraft}
          orgId={orgId}
          open={quickOpen}
          onClose={() => setQuickOpen(false)}
          onAdded={() => loadLeads(orgId)}
          onMore={({ fullName, phone, clientKey }) => {
            fullKey.current = clientKey ?? null;
            setQuickOpen(false);
            // Only what was just typed: nothing left over from an earlier recruit, and no consent.
            setNewLead({ fullName, phone, email: "", instagramHandle: "", classYear: "", major: "", hometown: "", referralSource: "", activeMemberConnections: [], communicationConsent: false });
            setAddOpen(true);
          }}
        />
      )}

      <Modal
        open={addOpen}
        onClose={() => { if (!savingLead) setAddOpen(false); }}
        title="Add recruit"
        description="All contact info is voluntary. SMS requires explicit opt-in."
        size="lg"
        footer={
          <>
            <Button variant="secondary" disabled={savingLead} onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button onClick={addLead} loading={savingLead} disabled={!newLead.fullName}>{leadUnsure ? "Save again" : "Add recruit"}</Button>
          </>
        }
      >
        <fieldset disabled={savingLead || leadUnsure}>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Input label="Full name" required value={newLead.fullName} onChange={(e) => setNewLead({ ...newLead, fullName: e.target.value })} placeholder="Jane Smith" />
            <Input label="Email" type="email" value={newLead.email} onChange={(e) => setNewLead({ ...newLead, email: e.target.value })} placeholder="jane@college.edu" />
            <Input label="Phone (optional)" type="tel" value={newLead.phone} onChange={(e) => setNewLead({ ...newLead, phone: e.target.value })} placeholder="+1 (555) 000-0000" />
            <Input label="Instagram handle (optional)" value={newLead.instagramHandle} onChange={(e) => setNewLead({ ...newLead, instagramHandle: e.target.value })} placeholder="@janesmithh" />
          </div>
          <PnmLeadAutofillFields
            values={{
              classYear: newLead.classYear,
              major: newLead.major,
              hometown: newLead.hometown,
              referralSource: newLead.referralSource,
              activeMemberConnections: newLead.activeMemberConnections,
            }}
            onChange={(patch) => setNewLead({ ...newLead, ...patch })}
            members={chapterMembers}
            universityId={universityId}
          />

          {/* Consent checkbox – mandatory for SMS */}
          <div className="border border-border rounded-lg p-4 bg-surface-1">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 rounded"
                checked={newLead.communicationConsent}
                onChange={(e) => setNewLead({ ...newLead, communicationConsent: e.target.checked })}
              />
              <div>
                <p className="text-sm font-medium">SMS communication consent</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Check only if this person has explicitly agreed to receive text messages from your chapter.
                  They can opt out at any time by replying STOP. Do not check this without their explicit consent.
                </p>
              </div>
            </label>
          </div>
        </div>
        </fieldset>
      </Modal>

      
      
      {tab === "analytics" && orgId && (
        <RecruitmentAnalyticsPanel orgId={orgId} />
      )}

      {tab === "recruitment" && (
        <RecruitmentLinksPanel orgName={orgName} joinSlug={joinSlug} />
      )}

      {tab === "connections" && orgId && (
        <PnmConnectionsTab orgId={orgId} leads={leads} />
      )}

      {tab === "matcher" && orgId && (
        <div className="grid lg:grid-cols-3 gap-5">
          <Card className="lg:col-span-1 max-h-[70vh] overflow-y-auto">
            <CardHeader title="Recruits" />
            <div className="space-y-1">
              {filtered.filter((l) => !["declined", "dropped"].includes(stageOf(l))).map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setMatcherPnmId(l.id)}
                  className={`w-full text-left p-2 rounded-lg text-sm transition-colors ${matcherPnmId === l.id ? "bg-greek-100 dark:bg-greek-950/40 font-medium" : "hover:bg-surface-1"}`}
                >
                  {l.full_name}
                  {l.interests?.length > 0 && (
                    <span className="text-xs text-muted-foreground block">{l.interests.length} interests</span>
                  )}
                </button>
              ))}
            </div>
          </Card>
          <div className="lg:col-span-2 space-y-5">
            <ProfileEnrichmentPanel
              orgId={orgId}
              pnm={leads.find((l) => l.id === matcherPnmId) ?? null}
              onEnriched={() => { loadLeads(orgId); setEnrichKey((k) => k + 1); }}
            />
            <RushMatchPanel
              orgId={orgId}
              pnm={leads.find((l) => l.id === matcherPnmId) ?? null}
              refreshKey={enrichKey}
            />
            <RelationshipGraphPanel
              orgId={orgId}
              pnm={leads.find((l) => l.id === matcherPnmId) ?? null}
              members={chapterMembers}
            />
          </div>
        </div>
      )}

      {tab === "bids" && orgId && (
        <BidVotesPanel orgId={orgId} timeZone={orgTimeZone} leads={leads} onChanged={() => loadLeads(orgId)} />
      )}

      {tab === "voting" && orgId && (
        <PnmVotingPanel orgId={orgId} leads={leads} />
      )}

      {tab === "events" && orgId && (
        <PnmEventsTab orgId={orgId} pnms={leads} />
      )}

      {/* Mass text modal */}
      <Modal
        open={textOpen}
        onClose={() => setTextOpen(false)}
        title="Send mass text"
        description={`Only sends to recruits who have opted in. ${leads.filter((l) => textConsentOf(l) === "yes").length} eligible.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setTextOpen(false)}>Cancel</Button>
            <Button onClick={sendMassText} disabled={!textBody || selectedLeads.length === 0}>
              Send texts
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="bg-yellow-50 dark:bg-yellow-950/20 border border-yellow-200 dark:border-yellow-800 rounded-lg p-3 text-sm text-yellow-800 dark:text-yellow-300">
            <strong>Consent required.</strong> Only opted-in recruits will receive messages. STOP/HELP handling is automatic. Quiet hours apply (9pm–9am).
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium">Message</label>
            <textarea
              className="min-h-[100px] w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring resize-none"
              placeholder="Hi {{name}}, ..."
              value={textBody}
              onChange={(e) => setTextBody(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">Use {"{{name}}"} for personalization. {textBody.length}/160 chars.</p>
          </div>
          <p className="text-xs text-muted-foreground">
            {selectedLeads.length === 0 ? "Select recruits in the list view to send to specific leads." : `${selectedLeads.length} leads selected.`}
          </p>
        </div>
      </Modal>
    </div>
  );
}
