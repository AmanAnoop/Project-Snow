"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { isDashboardOfficer } from "@/lib/dashboard-roles";
import { CaseObligations } from "@/components/standards/case-obligations";
import { localInputToIso } from "@/lib/datetime-local";
import { AlertTriangle, Calendar, Plus, Scale } from "lucide-react";
import { AddressAutocomplete } from "@/components/location/address-autocomplete";
import toast from "react-hot-toast";
import {
  Badge, Button, Card, EmptyState, ErrorState, OutOfDate, Input,
  Modal, PageHeader, PeoplePicker, Select, StatCard, Tabs, Textarea,
} from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { useOrg } from "@/hooks/use-org";
import { filterActiveMembers } from "@/lib/member-filters";

interface RestorativeAction {
  action: string;
  dueDate?: string;
  completed?: boolean;
}

interface StandardsCase {
  id: string;
  respondent_id: string | null;
  respondent_name: string | null;
  named_member_ids?: string[] | null;
  case_type: string;
  description: string;
  status: string;
  sanctions: string[];
  restorative_actions: RestorativeAction[];
  hearing_date: string | null;
  resolved_at: string | null;
  notes: string | null;
  created_at: string;
}

interface Member {
  id: string;
  full_name: string;
  role?: string;
}

const PANEL_LEVELS = [
  { value: "", label: "Choose board level…" },
  { value: "exec", label: "Exec board" },
  { value: "standards", label: "Standards board" },
  { value: "advisor", label: "Advisors" },
  { value: "committee", label: "Committee chairs" },
];

const NAMED_HINT = "They won't be able to open this case, even if they're officers.";

const STATUS_COLOR: Record<string, string> = {
  open: "yellow",
  hearing_scheduled: "blue",
  resolved: "green",
  appealed: "orange",
  closed: "gray",
};

const SANCTION_OPTIONS = [
  "Written warning",
  "Probation",
  "Social suspension",
  "Fine",
  "Service hours",
  "Education module",
  "Loss of privileges",
];

export default function StandardsPage() {
  const [cases, setCases] = useState<StandardsCase[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  /** Everyone on the roster, whatever their status: a case can name an advisor or an alum too. Null when it didn't load. */
  const [everyone, setEveryone] = useState<Member[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const { orgId, role, loading: orgLoading } = useOrg();
  const router = useRouter();
  // Cases are for officers; members go to their own obligations.
  useEffect(() => {
    if (!orgLoading && orgId && !isDashboardOfficer(role)) router.replace("/standards/mine");
  }, [orgLoading, orgId, role, router]);
  const [tab, setTab] = useState("open");
  const [createOpen, setCreateOpen] = useState(false);
  const [selected, setSelected] = useState<StandardsCase | null>(null);
  const [sanctionInput, setSanctionInput] = useState("");
  const [restorativeForm, setRestorativeForm] = useState({ action: "", dueDate: "" });
  const [editNotes, setEditNotes] = useState("");
  const [appealNotes, setAppealNotes] = useState("");
  // Who else the case names: "new" while creating, or null when the list is closed.
  const [namedFor, setNamedFor] = useState<"new" | "selected" | null>(null);
  const [namedIds, setNamedIds] = useState<string[]>([]);
  const [savingNamed, setSavingNamed] = useState(false);
  const [meetingOpen, setMeetingOpen] = useState(false);
  const [meetingForm, setMeetingForm] = useState({
    caseId: "",
    date: "",
    time: "",
    location: "",
    attendeeIds: [] as string[],
    notes: "",
  });

  const [form, setForm] = useState({
    respondentId: "",
    respondentName: "",
    caseType: "conduct",
    description: "",
    hearingDate: "",
    notes: "",
    panelLevel: "",
    panelMemberId: "",
    namedMemberIds: [] as string[],
  });

  const load = useCallback(async (oid: string) => {
    setLoading(true);
    setFailed(false);
    const read = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const [caseList, memberList] = await Promise.all([
      read(`/api/standards/cases?org_id=${encodeURIComponent(oid)}`),
      read(`/api/members?org_id=${encodeURIComponent(oid)}&scope=roster`),
    ]);
    const gotMembers = Array.isArray(memberList);
    const allMembers = gotMembers ? memberList : [];
    if (!Array.isArray(caseList)) setFailed(true);
    const memberData = filterActiveMembers(
      allMembers as Array<{ id: string; full_name: string; membership_status: string; role: string }>,
    ).map((m) => ({ id: m.id, full_name: m.full_name, role: m.role }));
    if (Array.isArray(caseList)) setCases((caseList as StandardsCase[]).map((c) => ({
      ...c,
      sanctions: c.sanctions ?? [],
      restorative_actions: (c.restorative_actions ?? []) as RestorativeAction[],
    })));
    setMembers(memberData as Member[]);
    setEveryone(gotMembers ? (allMembers as Member[]).map((m) => ({ id: m.id, full_name: m.full_name, role: m.role })) : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (orgId) load(orgId);
  }, [orgId, load]);

  useEffect(() => {
    if (selected) {
      setEditNotes(selected.notes ?? "");
      setAppealNotes("");
    }
  }, [selected]);

  async function createCase() {
    if (!orgId || !form.description) return;
    const member = members.find((m) => m.id === form.respondentId);
    const res = await fetch("/api/standards/cases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        respondentId: form.respondentId || null,
        respondentName: member?.full_name ?? (form.respondentName || null),
        caseType: form.caseType,
        description: form.description,
        hearingDate: form.hearingDate || null,
        notes: form.notes || null,
        panelLevel: form.panelLevel || null,
        panelMemberIds: form.panelMemberId ? [form.panelMemberId] : [],
        namedMemberIds: form.namedMemberIds,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error ?? "Could not create case");
      return;
    }
    toast.success("Case created");
    setCreateOpen(false);
    setForm({ respondentId: "", respondentName: "", caseType: "conduct", description: "", hearingDate: "", notes: "", panelLevel: "", panelMemberId: "", namedMemberIds: [] });
    load(orgId);
  }

  function openNamed(target: "new" | "selected") {
    setNamedIds(target === "new" ? form.namedMemberIds : selected?.named_member_ids ?? []);
    setNamedFor(target);
  }

  /** Who can be named. People already named are always listed, so saving never drops one by accident. */
  function peopleToName(): Array<{ id: string; name: string }> {
    const respondent = namedFor === "new" ? form.respondentId : selected?.respondent_id;
    const already = namedFor === "new" ? form.namedMemberIds : selected?.named_member_ids ?? [];
    const listed = (everyone ?? []).filter((m) => m.id !== respondent).map((m) => ({ id: m.id, name: m.full_name }));
    const known = new Set(listed.map((m) => m.id));
    return [...listed, ...already.filter((id) => !known.has(id)).map((id) => ({ id, name: "Former member" }))];
  }

  async function saveNamed() {
    if (!everyone) return;
    if (namedFor === "new") {
      setForm({ ...form, namedMemberIds: namedIds, panelMemberId: namedIds.includes(form.panelMemberId) ? "" : form.panelMemberId });
    } else {
      setSavingNamed(true);
      const saved = await patchCase({ namedMemberIds: namedIds });
      setSavingNamed(false);
      if (!saved) return;
    }
    setNamedFor(null);
  }

  /** "Pat Doe, Sam Lee" */
  function namesOf(ids: string[]): string {
    return ids.map((id) => everyone?.find((m) => m.id === id)?.full_name ?? "Former member").join(", ");
  }

  async function patchCase(updates: Record<string, unknown>): Promise<boolean> {
    if (!orgId || !selected) return false;
    const res = await fetch("/api/standards/cases", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caseId: selected.id, orgId, ...updates }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error ?? "Update failed");
      return false;
    }
    setCases((prev) => prev.map((c) => (c.id === selected.id ? { ...c, ...data } : c)));
    setSelected({ ...selected, ...data });
    toast.success("Case updated");
    return true;
  }

  async function updateStatus(id: string, status: string) {
    if (!orgId) return;
    const res = await fetch("/api/standards/cases", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caseId: id, orgId, status }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error ?? "Update failed");
      return;
    }
    setCases((prev) => prev.map((c) => (c.id === id ? { ...c, ...data } : c)));
    if (selected?.id === id) setSelected({ ...selected, ...data });
    toast.success(`Case ${status.replace("_", " ")}`);
    if (status === "closed" || status === "resolved") setSelected(null);
  }

  function addSanction(label: string) {
    if (!selected || !label) return;
    const next = [...new Set([...(selected.sanctions ?? []), label])];
    patchCase({ sanctions: next });
    setSanctionInput("");
  }

  function removeSanction(label: string) {
    if (!selected) return;
    patchCase({ sanctions: (selected.sanctions ?? []).filter((s) => s !== label) });
  }

  function addRestorative() {
    if (!selected || !restorativeForm.action.trim()) return;
    const next = [
      ...(selected.restorative_actions ?? []),
      { action: restorativeForm.action.trim(), dueDate: restorativeForm.dueDate || undefined, completed: false },
    ];
    patchCase({ restorativeActions: next });
    setRestorativeForm({ action: "", dueDate: "" });
  }

  function toggleRestorative(index: number) {
    if (!selected) return;
    const next = (selected.restorative_actions ?? []).map((r, i) =>
      i === index ? { ...r, completed: !r.completed } : r,
    );
    patchCase({ restorativeActions: next });
  }

  const filtered = cases.filter((c) => {
    if (tab === "appeals") return c.status === "appealed";
    if (tab === "all") return true;
    if (tab === "open") return ["open", "hearing_scheduled"].includes(c.status);
    return c.status === tab;
  });

  const open = cases.filter((c) => ["open", "hearing_scheduled"].includes(c.status)).length;
  const appealed = cases.filter((c) => c.status === "appealed").length;
  const resolved = cases.filter((c) => ["resolved", "closed"].includes(c.status)).length;

  function openMeetingModal(caseId?: string) {
    const c = caseId ? cases.find((x) => x.id === caseId) : selected;
    setMeetingForm({
      caseId: c?.id ?? "",
      date: c?.hearing_date?.slice(0, 10) ?? "",
      time: "",
      location: "",
      attendeeIds: c?.respondent_id ? [c.respondent_id] : [],
      notes: "",
    });
    setMeetingOpen(true);
  }

  async function scheduleMeeting() {
    if (!orgId || !meetingForm.caseId || !meetingForm.date) return;
    // A date and time typed in the browser is local time; send a real instant.
    const hearingAt = meetingForm.time
      ? localInputToIso(`${meetingForm.date}T${meetingForm.time}`)
      : meetingForm.date;
    const attendeeNames = meetingForm.attendeeIds
      .map((id) => members.find((m) => m.id === id)?.full_name)
      .filter(Boolean);
    const notes = [
      meetingForm.notes,
      meetingForm.location ? `Location: ${meetingForm.location}` : "",
      attendeeNames.length ? `Attendees: ${attendeeNames.join(", ")}` : "",
    ].filter(Boolean).join("\n");

    const res = await fetch("/api/standards/cases", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        caseId: meetingForm.caseId,
        orgId,
        status: "hearing_scheduled",
        hearingDate: hearingAt,
        notes: notes || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error ?? "Could not schedule meeting");
      return;
    }
    toast.success("Standards meeting scheduled");
    setMeetingOpen(false);
    load(orgId);
    if (selected?.id === meetingForm.caseId) {
      setSelected({ ...selected, ...data });
    }
  }

  async function fileAppeal() {
    if (!selected || !appealNotes.trim() || !orgId) return;
    const notes = `${selected.notes ?? ""}\n\n[Appeal ${formatDate(new Date())}] ${appealNotes.trim()}`.trim();
    const res = await fetch("/api/standards/cases", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caseId: selected.id, orgId, status: "appealed", notes }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error ?? "Appeal failed");
      return;
    }
    setCases((prev) => prev.map((c) => (c.id === selected.id ? { ...c, ...data } : c)));
    setSelected({ ...selected, ...data });
    setAppealNotes("");
    toast.success("Appeal recorded");
  }

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Standards & Accountability"
        description="Manage standards cases with permission controls and audit logs"
        action={
          <div className="flex gap-2 flex-wrap">
            <Button size="sm" variant="secondary" className="officer-touch" icon={<Calendar size={14} />} onClick={() => openMeetingModal()} disabled={cases.length === 0}>
              Schedule meeting
            </Button>
            <Button size="sm" className="officer-touch" icon={<Plus size={14} />} onClick={() => setCreateOpen(true)}>New case</Button>
          </div>
        }
      />
      <OutOfDate show={failed && cases.length > 0} onRetry={() => { void (orgId && load(orgId)); }} />

      <p className="text-sm text-muted-foreground">
        Cases that name you go to another officer and aren&apos;t listed here.{" "}
        <Link href="/standards/mine" className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-4">My obligations</Link>
      </p>

      <div className="grid grid-cols-3 gap-3">
        <StatCard title="Open cases" value={open} deltaType={open > 0 ? "down" : "neutral"} icon={<AlertTriangle size={18} />} />
        <StatCard title="Total cases" value={cases.length} icon={<Scale size={18} />} />
        <StatCard title="Resolved" value={resolved} deltaType="up" icon={<Scale size={18} />} />
      </div>

      <Tabs
        tabs={[
          { id: "open", label: "Open", count: open },
          { id: "appeals", label: "Appeals", count: appealed },
          { id: "resolved", label: "Resolved" },
          { id: "all", label: "All", count: cases.length },
        ]}
        active={tab}
        onChange={setTab}
      />

      {loading ? (
        <div className="space-y-2">{[1, 2, 3].map((i) => <Card key={i} className="h-16 animate-pulse bg-surface-2 border-0">&nbsp;</Card>)}</div>
      ) : failed && cases.length === 0 ? (
        <ErrorState title="The cases didn't load" onRetry={() => { void (orgId && load(orgId)); }} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Scale size={24} />}
          title={tab === "open" ? "No open cases" : "No cases found"}
          action={tab === "open" ? <Button size="sm" onClick={() => setCreateOpen(true)}>Create case</Button> : undefined}
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((c) => (
            <Card
              key={c.id}
              onClick={() => setSelected(c)}
              className="cursor-pointer hover:border-greek-300 transition-colors"
            >
              <div className="flex items-start gap-3">
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${c.case_type === "conduct" ? "bg-red-50 dark:bg-red-950/30" : "bg-yellow-50 dark:bg-yellow-950/30"}`}>
                  <Scale size={16} className={c.case_type === "conduct" ? "text-red-600" : "text-yellow-600"} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-semibold text-sm text-foreground">
                      {c.respondent_name ? `Case: ${c.respondent_name}` : "Anonymous case"}
                    </p>
                    <Badge label={c.status.replace("_", " ")} color={STATUS_COLOR[c.status] as "green"} />
                    <Badge label={c.case_type.replace("_", " ")} color="gray" />
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{c.description}</p>
                  <div className="flex items-center gap-3 mt-1">
                    <span className="text-xs text-muted-foreground">Opened {formatDate(c.created_at)}</span>
                    {c.hearing_date && <span className="text-xs text-blue-600">Hearing: {formatDate(c.hearing_date)}</span>}
                    {(c.sanctions?.length ?? 0) > 0 && (
                      <span className="text-xs text-red-600">{c.sanctions.length} sanction(s)</span>
                    )}
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create standards case"
        description="All case data is restricted to officers with standards permissions."
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={createCase} disabled={!form.description}>Create case</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Respondent (member)"
            value={form.respondentId}
            onChange={(e) => setForm({ ...form, respondentId: e.target.value, respondentName: "", namedMemberIds: form.namedMemberIds.filter((id) => id !== e.target.value), panelMemberId: form.panelMemberId === e.target.value ? "" : form.panelMemberId })}
            options={[
              { value: "", label: "Anonymous / not listed" },
              ...(everyone ?? []).map((m) => ({ value: m.id, label: m.full_name })),
            ]}
          />
          {!form.respondentId && (
            <Input
              label="Respondent name (if not on roster)"
              hint="If they're on the roster, pick them above. Then another officer handles the case."
              value={form.respondentName}
              onChange={(e) => setForm({ ...form, respondentName: e.target.value })}
            />
          )}
          <div>
            <p className="text-sm font-medium">Other people named (optional)</p>
            <p className="text-xs text-muted-foreground">{NAMED_HINT}</p>
            {form.namedMemberIds.length > 0 && <p className="mt-1 text-sm">{namesOf(form.namedMemberIds)}</p>}
            <Button size="lg" variant="secondary" className="mt-2" onClick={() => openNamed("new")}>
              {form.namedMemberIds.length > 0 ? "Change people" : "Add people"}
            </Button>
          </div>
          <Select label="Case type" value={form.caseType} onChange={(e) => setForm({ ...form, caseType: e.target.value })} options={[
            { value: "conduct", label: "Conduct" },
            { value: "attendance", label: "Attendance violation" },
            { value: "dues", label: "Dues violation" },
            { value: "other", label: "Other" },
          ]} />
          <Select
            label="Board level"
            value={form.panelLevel}
            onChange={(e) => setForm({ ...form, panelLevel: e.target.value, panelMemberId: "" })}
            options={PANEL_LEVELS}
          />
          {form.panelLevel && (
            <Select
              label="Member to meet with respondent"
              value={form.panelMemberId}
              onChange={(e) => setForm({ ...form, panelMemberId: e.target.value })}
              options={[
                { value: "", label: "Select member…" },
                ...members
                  .filter((m) => m.id !== form.respondentId && !form.namedMemberIds.includes(m.id))
                  .filter((m) => {
                    if (form.panelLevel === "exec") {
                      return ["owner", "president", "vice_president", "treasurer", "secretary"].includes(m.role ?? "");
                    }
                    if (form.panelLevel === "standards") {
                      return ["standards_chair", "vice_president", "president"].includes(m.role ?? "");
                    }
                    if (form.panelLevel === "advisor") {
                      return m.role === "advisor";
                    }
                    return !["general_member", "new_member"].includes(m.role ?? "");
                  })
                  .map((m) => ({ value: m.id, label: m.full_name })),
              ]}
            />
          )}
          <Textarea label="Description *" placeholder="Describe the situation..." value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="min-h-[100px]" />
          <Input label="Hearing date (optional)" type="date" value={form.hearingDate} onChange={(e) => setForm({ ...form, hearingDate: e.target.value })} />
          <Textarea label="Notes" placeholder="Internal notes..." value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </div>
      </Modal>

      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title={selected ? `Case: ${selected.respondent_name ?? "Anonymous"}` : ""}
        size="lg"
        footer={
          <div className="flex gap-2 flex-wrap w-full">
            {selected?.status === "open" && (
              <>
                <Button variant="secondary" onClick={() => openMeetingModal(selected.id)}>Schedule meeting</Button>
                <Button onClick={() => updateStatus(selected.id, "resolved")}>Mark resolved</Button>
              </>
            )}
            {selected?.status === "hearing_scheduled" && (
              <Button onClick={() => updateStatus(selected.id, "resolved")}>Mark resolved</Button>
            )}
            {selected?.status === "resolved" && (
              <>
                <Button variant="secondary" onClick={() => updateStatus(selected.id, "appealed")}>Record appeal</Button>
                <Button variant="secondary" onClick={() => updateStatus(selected.id, "closed")}>Close case</Button>
              </>
            )}
            {selected?.status === "appealed" && (
              <>
                <Button onClick={() => updateStatus(selected.id, "resolved")}>Uphold decision</Button>
                <Button variant="secondary" onClick={() => updateStatus(selected.id, "open")}>Reopen case</Button>
              </>
            )}
            <Button variant="secondary" onClick={() => setSelected(null)} className="ml-auto">Close</Button>
          </div>
        }
      >
        {selected && (
          <div className="space-y-4">
            <div className="flex gap-2 flex-wrap">
              <Badge label={selected.status.replace("_", " ")} color={STATUS_COLOR[selected.status] as "green"} />
              <Badge label={selected.case_type.replace("_", " ")} color="gray" />
            </div>
            <div>
              <p className="text-xs text-muted-foreground font-medium mb-1">Description</p>
              <p className="text-sm text-foreground whitespace-pre-wrap">{selected.description}</p>
            </div>

            <div>
              <p className="text-xs text-muted-foreground font-medium mb-1">Other people named</p>
              <p className="text-sm text-foreground">{selected.named_member_ids?.length ? namesOf(selected.named_member_ids) : "No one else"}</p>
              <p className="text-xs text-muted-foreground">{NAMED_HINT}</p>
              <Button size="lg" variant="secondary" className="mt-2" onClick={() => openNamed("selected")}>Change people</Button>
            </div>

            <div>
              <p className="text-xs text-muted-foreground font-medium mb-2">Sanctions</p>
              <div className="flex flex-wrap gap-2 mb-2">
                {(selected.sanctions ?? []).map((s) => (
                  <button aria-label="Remove sanction" key={s} type="button" onClick={() => removeSanction(s)} className="inline-flex">
                    <Badge label={`${s} ×`} color="red" />
                  </button>
                ))}
              </div>
              <div className="flex gap-2 flex-wrap">
                <Select
                  value={sanctionInput}
                  onChange={(e) => setSanctionInput(e.target.value)}
                  options={[{ value: "", label: "Add sanction..." }, ...SANCTION_OPTIONS.map((s) => ({ value: s, label: s }))]}
                />
                <Button size="sm" variant="secondary" onClick={() => addSanction(sanctionInput)} disabled={!sanctionInput}>
                  Add
                </Button>
              </div>
            </div>

            {orgId && <CaseObligations orgId={orgId} caseId={selected.id} hasRespondent={Boolean(selected.respondent_id)} />}

            <div>
              <p className="text-xs text-muted-foreground font-medium mb-2">Restorative actions</p>
              <div className="space-y-2 mb-2">
                {(selected.restorative_actions ?? []).map((r, i) => (
                  <label key={`${r.action}-${i}`} className="flex items-start gap-2 text-sm">
                    <input type="checkbox" checked={Boolean(r.completed)} onChange={() => toggleRestorative(i)} />
                    <span className={r.completed ? "line-through text-muted-foreground" : ""}>
                      {r.action}
                      {r.dueDate ? ` (due ${formatDate(r.dueDate)})` : ""}
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <Input placeholder="Action (e.g. apology letter)" value={restorativeForm.action} onChange={(e) => setRestorativeForm({ ...restorativeForm, action: e.target.value })} />
                <Input type="date" value={restorativeForm.dueDate} onChange={(e) => setRestorativeForm({ ...restorativeForm, dueDate: e.target.value })} />
                <Button size="sm" onClick={addRestorative} disabled={!restorativeForm.action.trim()}>Add</Button>
              </div>
            </div>

            <Textarea
              label="Internal notes"
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              onBlur={() => {
                if (editNotes !== (selected.notes ?? "")) patchCase({ notes: editNotes });
              }}
            />

            {selected.hearing_date && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-blue-50 dark:bg-blue-950/20 text-blue-700 dark:text-blue-400 text-sm">
                <AlertTriangle size={14} />
                Hearing scheduled: {formatDate(selected.hearing_date)}
              </div>
            )}

            {selected.status === "resolved" && (
              <div className="border-t border-border pt-4 space-y-2">
                <p className="text-xs font-medium text-muted-foreground">File appeal</p>
                <Textarea
                  placeholder="Appeal rationale and requested outcome..."
                  value={appealNotes}
                  onChange={(e) => setAppealNotes(e.target.value)}
                  className="min-h-[80px]"
                />
                <Button size="sm" variant="secondary" onClick={fileAppeal} disabled={!appealNotes.trim()}>
                  Submit appeal
                </Button>
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={namedFor !== null}
        onClose={() => setNamedFor(null)}
        title="Who else does this case name?"
        description={NAMED_HINT}
        size="lg"
        footer={
          <>
            <Button size="lg" variant="secondary" onClick={() => setNamedFor(null)}>Cancel</Button>
            <Button size="lg" loading={savingNamed} onClick={saveNamed} disabled={!everyone}>{namedFor === "new" ? "Done" : "Save people"}</Button>
          </>
        }
      >
        {everyone ? (
          <PeoplePicker
            label="Who else does this case name?"
            people={peopleToName()}
            value={namedIds}
            onChange={setNamedIds}
          />
        ) : (
          <div role="alert" className="space-y-2">
            <p className="text-sm">The roster didn&apos;t load, so people can&apos;t be changed right now.</p>
            <Button size="lg" variant="secondary" onClick={() => orgId && load(orgId)}>Try again</Button>
          </div>
        )}
      </Modal>

      <Modal
        open={meetingOpen}
        onClose={() => setMeetingOpen(false)}
        title="Schedule standards meeting"
        description="Set hearing date, location, and attendees"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMeetingOpen(false)}>Cancel</Button>
            <Button onClick={scheduleMeeting} disabled={!meetingForm.caseId || !meetingForm.date}>Schedule</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Case"
            value={meetingForm.caseId}
            onChange={(e) => {
              const c = cases.find((x) => x.id === e.target.value);
              setMeetingForm({
                ...meetingForm,
                caseId: e.target.value,
                attendeeIds: c?.respondent_id ? [c.respondent_id] : [],
              });
            }}
            options={[
              { value: "", label: "Select case…" },
              ...cases
                .filter((c) => ["open", "hearing_scheduled", "appealed"].includes(c.status))
                .map((c) => ({
                  value: c.id,
                  label: c.respondent_name ? `Case: ${c.respondent_name}` : `Case ${c.id.slice(0, 8)}`,
                })),
            ]}
          />
          <div className="grid sm:grid-cols-2 gap-3">
            <Input label="Meeting date *" type="date" value={meetingForm.date} onChange={(e) => setMeetingForm({ ...meetingForm, date: e.target.value })} />
            <Input label="Start time" type="time" value={meetingForm.time} onChange={(e) => setMeetingForm({ ...meetingForm, time: e.target.value })} />
          </div>
          <AddressAutocomplete
            label="Location"
            value={meetingForm.location}
            onSelect={({ address }) => setMeetingForm({ ...meetingForm, location: address })}
          />
          <div>
            <p className="text-sm font-medium mb-2">Attendees (members)</p>
            <div className="max-h-40 overflow-y-auto space-y-1 border border-border rounded-lg p-2">
              {members.map((m) => (
                <label key={m.id} className="flex items-center gap-2 text-sm min-h-[36px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={meetingForm.attendeeIds.includes(m.id)}
                    onChange={() => {
                      setMeetingForm((prev) => ({
                        ...prev,
                        attendeeIds: prev.attendeeIds.includes(m.id)
                          ? prev.attendeeIds.filter((id) => id !== m.id)
                          : [...prev.attendeeIds, m.id],
                      }));
                    }}
                  />
                  {m.full_name}
                </label>
              ))}
            </div>
          </div>
          <Textarea label="Meeting notes" value={meetingForm.notes} onChange={(e) => setMeetingForm({ ...meetingForm, notes: e.target.value })} className="min-h-[80px]" />
        </div>
      </Modal>
    </div>
  );
}
