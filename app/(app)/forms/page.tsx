"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { Bell, ClipboardList, Copy, Download, Eye, Link2, MoreHorizontal, Pencil, Plus, ScanLine, Trash2, Users } from "lucide-react";
import { SortableFormFields, type FormFieldItem } from "@/components/forms/sortable-form-fields";
import { FormCompletionGrid } from "@/components/forms/form-completion-grid";
import { FormResponsesPanel } from "@/components/forms/form-responses-panel";
import { useAiOn } from "@/components/ai/ai-only";
import { FormScanPanel } from "@/components/forms/form-scan-panel";
import { FormSignersModal } from "@/components/forms/form-signers-modal";
import { usePermissions } from "@/hooks/use-permissions";
import { formatInZone, isPastDateKey } from "@/lib/datetime";
import { isPublicFormClosed } from "@/lib/form-public";
import { SignAgainDialog } from "@/components/forms/sign-again-dialog";
import { SignaturePad } from "@/components/forms/signature-pad";
import { formTypesFor, templateTypeFor } from "@/lib/form-types";
import type { ScannedFormDraft } from "@/lib/form-ai";
import toast from "react-hot-toast";
import { useOrg } from "@/hooks/use-org";
import {
  Badge, Button, Card
, EmptyState, ErrorState, Input,
  Modal, PageHeader, Select, StatCard, Tabs, useConfirm
} from "@/components/ui";
import { formatDate } from "@/lib/utils";

interface FormTemplate {
  id: string;
  org_id: string;
  title: string;
  description: string | null;
  type: string;
  fields: FormField[];
  is_required: boolean;
  due_date: string | null;
  signatures_valid_until?: string | null;
  share_token?: string | null;
  event_id?: string | null;
  created_at: string;
}

interface FormField {
  id: string;
  label: string;
  type: "text" | "textarea" | "select" | "checkbox" | "date" | "signature" | "number";
  required: boolean;
  options?: string[];
  placeholder?: string;
  page?: number;
  showWhen?: { fieldId: string; equals: string | boolean };
}

const TEMPLATE_FORMS: Array<{ title: string; type: string; fields: FormField[] }> = [
  {
    title: "Anti-Hazing Acknowledgement",
    type: "code_of_conduct",
    fields: [
      { id: "1", label: "I have read and understand the anti-hazing policy", type: "checkbox", required: true },
      { id: "2", label: "I agree to uphold these standards and report any violations", type: "checkbox", required: true },
      { id: "3", label: "Electronic signature", type: "signature", required: true },
      { id: "4", label: "Date", type: "date", required: true },
    ],
  },
  {
    title: "Emergency Contact Form",
    type: "emergency_contact",
    fields: [
      { id: "1", label: "Emergency contact name", type: "text", required: true, placeholder: "Full name" },
      { id: "2", label: "Relationship", type: "select", required: true, options: ["Parent", "Guardian", "Sibling", "Spouse", "Friend", "Other"] },
      { id: "3", label: "Phone number", type: "text", required: true, placeholder: "+1 (555) 000-0000" },
      { id: "4", label: "Email (optional)", type: "text", required: false, placeholder: "email@example.com" },
      { id: "5", label: "Medical conditions or allergies to note", type: "textarea", required: false },
    ],
  },
  {
    title: "Travel Authorization Form",
    type: "travel_form",
    fields: [
      { id: "1", label: "Trip destination", type: "text", required: true },
      { id: "2", label: "Travel dates", type: "text", required: true, placeholder: "March 15-17, 2025" },
      { id: "3", label: "I authorize travel on behalf of the organization", type: "checkbox", required: true },
      { id: "4", label: "Emergency contact for this trip", type: "text", required: true },
      { id: "5", label: "Emergency contact phone", type: "text", required: true },
      { id: "6", label: "Signature", type: "signature", required: true },
    ],
  },
];

export default function FormsPage() {
  const confirm = useConfirm();
  const { orgId, orgType, orgTimeZone } = useOrg();
  const { can } = usePermissions();
  const isOfficer = can("manage_org_settings") || can("manage_documents");
  const [signersFormId, setSignersFormId] = useState<string | null>(null);
  const [signerCounts, setSignerCounts] = useState<Record<string, { signed: number; notSigned: number; overdue: boolean }>>({});
  const [forms, setForms] = useState<FormTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState("forms");
  const aiOn = useAiOn(orgId);
  const [menuFormId, setMenuFormId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [previewForm, setPreviewForm] = useState<FormTemplate | null>(null);
  const [responseTotal, setResponseTotal] = useState(0);
  const [reminding, setReminding] = useState(false);

  const [newForm, setNewForm] = useState({
    title: "", type: "general", description: "",
    isRequired: false, dueDate: "", signaturesValidUntil: "",
  });
  const [fields, setFields] = useState<FormField[]>([]);
  const [editingFormId, setEditingFormId] = useState<string | null>(null);
  /** A form that changed after people signed it: ask whether they sign again. */
  const [changedForm, setChangedForm] = useState<{ id: string; title: string; signed: number } | null>(null);

  const load = useCallback(async (oid: string) => {
    setLoading(true);
    setFailed(false);
    const res = await fetch(`/api/forms?org_id=${encodeURIComponent(oid)}`).catch(() => null);
    const list = res?.ok ? ((await res.json().catch(() => null)) as FormTemplate[] | null) : null;
    if (!list) {
      setFailed(true);
      setLoading(false);
      toast.error("The forms didn't load. Try again.");
      return;
    }
    setForms(list);
    const sigRes = await fetch(`/api/forms/signers?org_id=${encodeURIComponent(oid)}`);
    if (sigRes.ok) setSignerCounts(((await sigRes.json()) as { forms?: typeof signerCounts }).forms ?? {});
    const respRes = await fetch(`/api/forms/responses?org_id=${encodeURIComponent(oid)}`);
    if (respRes.ok) {
      const json = await respRes.json();
      setResponseTotal(json.total ?? 0);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (orgId) load(orgId);
  }, [orgId, load]);

  function addField() {
    setFields((prev) => [...prev, {
      id: String(Date.now()),
      label: "",
      type: "text",
      required: false,
    }]);
  }

  function openEditForm(form: FormTemplate) {
    setEditingFormId(form.id);
    setNewForm({
      title: form.title,
      type: form.type,
      description: form.description ?? "",
      isRequired: form.is_required,
      dueDate: form.due_date?.slice(0, 10) ?? "",
        signaturesValidUntil: form.signatures_valid_until ?? "",
    });
    setFields(form.fields);
    setCreateOpen(true);
  }

  function copyMemberLink(form: FormTemplate) {
    const url = `${window.location.origin}/forms/${form.id}/fill`;
    navigator.clipboard.writeText(url);
    toast.success("Member fill link copied");
  }

  function copyPublicLink(form: FormTemplate) {
    if (!form.share_token) {
      toast.error("Share link not ready — save the form again or refresh");
      return;
    }
    const url = `${window.location.origin}/f/${form.share_token}`;
    navigator.clipboard.writeText(url);
    if (isPublicFormClosed(form.due_date, orgTimeZone)) {
      toast("Link copied, but it's closed because the due date has passed. Edit the due date to open it again.", { duration: 8000 });
      return;
    }
    toast.success("Public form link copied (anyone can submit)");
  }

  async function duplicateForm(form: FormTemplate) {
    if (!orgId) return;
    const res = await fetch("/api/forms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        title: `${form.title} (copy)`,
        type: form.type,
        description: form.description,
        fields: form.fields,
        isRequired: false,
        dueDate: form.due_date?.slice(0, 10) ?? "",
        signaturesValidUntil: form.signatures_valid_until ?? "",
      }),
    });
    if (!res.ok) {
      toast.error("Duplicate failed");
      return;
    }
    toast.success("Form duplicated");
    load(orgId);
  }

  async function exportResponses(form: FormTemplate) {
    if (!orgId) return;
    const res = await fetch(
      `/api/forms/responses?org_id=${encodeURIComponent(orgId)}&form_id=${encodeURIComponent(form.id)}&export=csv`,
    );
    if (!res.ok) {
      const body = await res.json().catch(() => null) as { error?: string } | null;
      toast.error(body?.error ?? "Export failed");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${form.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-responses.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Responses exported");
  }

  async function remindMissing(formId?: string) {
    if (!orgId) return;
    setReminding(true);
    const res = await fetch("/api/forms/remind", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, formId }),
    });
    const data = await res.json();
    setReminding(false);
    if (res.ok) toast.success(data.message ?? "Reminders sent");
    else toast.error(data.error ?? "Reminder failed");
  }

  function applyScannedDraft(draft: ScannedFormDraft) {
    setNewForm({
      title: draft.title,
      type: draft.type,
      description: draft.description ?? "",
      isRequired: false,
      dueDate: "", signaturesValidUntil: "",
    });
    setFields(draft.fields);
    setTab("forms");
    setCreateOpen(true);
  }

  async function saveForm() {
    if (!orgId || !newForm.title || fields.length === 0) return;
    const payload = {
      orgId,
      title: newForm.title,
      type: newForm.type,
      description: newForm.description,
      fields,
      isRequired: newForm.isRequired,
      dueDate: newForm.dueDate,
      signaturesValidUntil: newForm.signaturesValidUntil,
      ...(editingFormId ? { id: editingFormId } : {}),
    };
    const res = await fetch("/api/forms", {
      method: editingFormId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(data.error ?? "Failed to save form"); return; }
    toast.success(editingFormId ? "Form updated" : "Form created");
    if (data.signedEarlierVersion > 0) setChangedForm({ id: String(data.id), title: String(data.title), signed: Number(data.signedEarlierVersion) });
    setCreateOpen(false);
    setEditingFormId(null);
    setNewForm({ title: "", type: "general", description: "", isRequired: false, dueDate: "", signaturesValidUntil: "" });
    setFields([]);
    load(orgId);
  }

  async function createFromTemplate(template: typeof TEMPLATE_FORMS[0]) {
    if (!orgId) return;
    const res = await fetch("/api/forms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        title: template.title,
        type: templateTypeFor(orgType, template.type),
        fields: template.fields,
        isRequired: true,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { toast.error(data.error ?? "Failed"); return; }
    toast.success(`"${template.title}" created from template`);
    load(orgId);
  }

  async function deleteForm(id: string) {
    if (!(await confirm({ title: "Delete this form?", description: "This can't be undone.", confirmLabel: "Delete form", danger: true }))) return;
    const res = await fetch(`/api/forms?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      toast.error(data.error ?? "Delete failed");
      return;
    }
    setForms((prev) => prev.filter((f) => f.id !== id));
  }

  const required = forms.filter((f) => f.is_required);

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Forms & Signatures"
        description="Build and manage waivers, consent forms, and required documents"
        action={
          <div className="flex gap-2 flex-wrap">
            {required.length > 0 && (
              <Button size="sm" variant="secondary" loading={reminding} icon={<Bell size={14} />} onClick={() => remindMissing()}>
                Remind missing
              </Button>
            )}
            {aiOn && (
              <Button size="sm" variant="secondary" icon={<ScanLine size={14} />} onClick={() => setTab("scan")}>
                Scan with AI
              </Button>
            )}
            <Button size="sm" icon={<Plus size={14} />} onClick={() => { setEditingFormId(null); setFields([]); setCreateOpen(true); }}>
              Build form
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-3 gap-3">
        <StatCard title="Active forms" value={forms.length} icon={<ClipboardList size={18} />} />
        <StatCard title="Required forms" value={required.length} icon={<ClipboardList size={18} />} />
        <StatCard title="Responses" value={responseTotal} icon={<ClipboardList size={18} />} />
      </div>

      <Tabs
        tabs={[
          { id: "forms", label: "My forms", count: forms.length },
          { id: "completion", label: "Completion" },
          { id: "responses", label: "Responses" },
          ...(aiOn ? [{ id: "scan" as const, label: "Scan with AI" }] : []),
          { id: "templates", label: "Templates" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "forms" && (
        loading ? (
          <div className="space-y-2">{[1,2,3].map((i) => <Card key={i} className="h-14 animate-pulse bg-surface-2 border-0">&nbsp;</Card>)}</div>
        ) : failed && forms.length === 0 ? (
        <ErrorState title="The forms didn't load" onRetry={() => { void (orgId && load(orgId)); }} />
      ) : forms.length === 0 ? (
          <EmptyState
            icon={<ClipboardList size={24} />}
            title="No forms yet"
            description="Build custom forms or start from a template."
            action={<Button size="sm" icon={<Plus size={14} />} onClick={() => setCreateOpen(true)}>Build form</Button>}
          />
        ) : (
          <div className="space-y-2">
            {forms.map((form) => (
              <Card key={form.id} padding="sm">
                <div className="flex items-center gap-3">
                  <ClipboardList size={16} className="text-muted-foreground flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-medium text-sm">{form.title}</p>
                      {form.is_required && <Badge label="Required" color="green" />}
                      {form.event_id && <Badge label="Event form" color="blue" />}
                      <Badge label={form.type.replace(/_/g, " ")} color="gray" />
                      {(() => {
                        const counts = signerCounts[form.id];
                        const overdue = counts ? counts.overdue : (form.is_required && isPastDateKey(form.due_date?.slice(0, 10), orgTimeZone));
                        return overdue ? <Badge label="Overdue" color="red" /> : null;
                      })()}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {form.fields.length} field{form.fields.length !== 1 ? "s" : ""} · Created {formatDate(form.created_at)}
                      {form.due_date ? (
                        <span className={signerCounts[form.id]?.overdue ? "text-red-600 font-medium" : undefined}>
                          {` · Due ${formatInZone(form.due_date.slice(0, 10), "date", orgTimeZone)}`}
                        </span>
                      ) : ""}
                      {isOfficer && signerCounts[form.id] && (
                        <button
                          type="button"
                          className="ml-1 underline hover:text-foreground"
                          onClick={() => setSignersFormId(form.id)}
                        >
                          {` · ${signerCounts[form.id].signed} signed, ${signerCounts[form.id].notSigned} still to sign`}
                        </button>
                      )}
                    </p>
                  </div>
                  <div className="flex gap-1 flex-shrink-0 items-center relative">
                    <Link href={`/forms/${form.id}/fill`} className="inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-foreground underline underline-offset-4 hover:bg-bg-subtle" aria-label={`Fill ${form.title}`}>
                      Fill
                    </Link>
                    <button onClick={() => openEditForm(form)} type="button" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground" title="Edit form" aria-label={`Edit ${form.title}`}>
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setMenuFormId(menuFormId === form.id ? null : form.id)}
                      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                      aria-label={`More for ${form.title}`}
                      aria-expanded={menuFormId === form.id}
                    >
                      <MoreHorizontal size={14} />
                    </button>
                    {menuFormId === form.id && (
                      <div className="absolute right-0 top-full mt-1 z-10 min-w-[180px] rounded-lg border border-border bg-card shadow-lg py-1">
                        <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-surface-1 flex items-center gap-2" onClick={() => { copyPublicLink(form); setMenuFormId(null); }}>
                          <Link2 size={14} /> Public link
                        </button>
                        <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-surface-1 flex items-center gap-2" onClick={() => { copyMemberLink(form); setMenuFormId(null); }}>
                          <Copy size={14} /> Member link
                        </button>
                        {isOfficer && (
                          <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-surface-1 flex items-center gap-2" onClick={() => { setSignersFormId(form.id); setMenuFormId(null); }}>
                            <Users size={14} /> Who signed
                          </button>
                        )}
                        <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-surface-1 flex items-center gap-2" onClick={() => { exportResponses(form); setMenuFormId(null); }}>
                          <Download size={14} /> Export
                        </button>
                        <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-surface-1 flex items-center gap-2" onClick={() => { duplicateForm(form); setMenuFormId(null); }}>
                          <Copy size={14} /> Duplicate
                        </button>
                        {form.is_required && (
                          <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-surface-1 flex items-center gap-2" onClick={() => { remindMissing(form.id); setMenuFormId(null); }}>
                            <Bell size={14} /> Remind missing
                          </button>
                        )}
                        <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-surface-1 flex items-center gap-2" onClick={() => { setPreviewForm(form); setMenuFormId(null); }}>
                          <Eye size={14} /> Preview
                        </button>
                        <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-red-50 text-red-600 flex items-center gap-2" onClick={() => { deleteForm(form.id); setMenuFormId(null); }}>
                          <Trash2 size={14} /> Delete
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )
      )}

      {changedForm && orgId && (
        <SignAgainDialog
          orgId={orgId}
          form={changedForm}
          onClose={(asked) => { setChangedForm(null); if (asked) void load(orgId); }}
        />
      )}

      {tab === "completion" && orgId && <FormCompletionGrid orgId={orgId} />}

      {tab === "responses" && orgId && <FormResponsesPanel orgId={orgId} forms={forms} />}

      {tab === "scan" && aiOn && (
        <FormScanPanel
          orgId={orgId}
          onApplyToBuilder={applyScannedDraft}
          onSaved={() => orgId && load(orgId)}
        />
      )}

      {tab === "templates" && (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">Start from a pre-built template. You can customize after creating.</p>
          <div className="grid sm:grid-cols-2 gap-3">
            {TEMPLATE_FORMS.map((template) => (
              <Card key={template.title} padding="sm" className="hover:border-greek-300 transition-colors">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-sm">{template.title}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{template.fields.length} fields · {template.type.replace(/_/g, " ")}</p>
                    <div className="flex flex-wrap gap-1 mt-2">
                      {template.fields.slice(0, 3).map((f) => (
                        <span key={f.id} className="text-[10px] bg-surface-2 rounded px-1.5 py-0.5 text-muted-foreground">{f.label}</span>
                      ))}
                      {template.fields.length > 3 && <span className="text-[10px] text-muted-foreground">+{template.fields.length - 3} more</span>}
                    </div>
                  </div>
                  <Button size="sm" onClick={() => createFromTemplate(template)}>Use</Button>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Build form modal */}
      <Modal
        open={createOpen}
        onClose={() => { setCreateOpen(false); setEditingFormId(null); }}
        title={editingFormId ? "Edit form" : "Build form"}
        size="xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={saveForm} disabled={!newForm.title || fields.length === 0}>Save form</Button>
          </>
        }
      >
        <div className="forms-builder-shell">
          <aside className="forms-builder-settings">
            <p className="text-xs font-medium text-muted-foreground mb-3">Form settings</p>
            <div className="space-y-3">
              <Input label="Form title *" value={newForm.title} onChange={(e) => setNewForm({ ...newForm, title: e.target.value })} placeholder="Anti-Hazing Acknowledgement" />
              <Select label="Form type" value={newForm.type} onChange={(e) => setNewForm({ ...newForm, type: e.target.value })} options={formTypesFor(orgType)} />
              <Input label="Due date (optional)" hint="The public link closes after this day. Members can still submit late." type="date" value={newForm.dueDate} onChange={(e) => setNewForm({ ...newForm, dueDate: e.target.value })} />
              <Input label="Signatures count through (optional)" hint="After this day everyone who signed is asked once to sign again. What they signed is kept." type="date" value={newForm.signaturesValidUntil} onChange={(e) => setNewForm({ ...newForm, signaturesValidUntil: e.target.value })} />
              <label className="flex items-center gap-2 cursor-pointer min-h-[44px]">
                <input type="checkbox" className="rounded" checked={newForm.isRequired} onChange={(e) => setNewForm({ ...newForm, isRequired: e.target.checked })} />
                <span className="text-sm">Required for all members</span>
              </label>
              <p className="text-xs text-muted-foreground pt-2 border-t border-border">
                {fields.length} field{fields.length !== 1 ? "s" : ""} · Drag to reorder on the right
              </p>
            </div>
          </aside>
          <div className="forms-builder-fields">
            <p className="text-xs font-medium text-muted-foreground mb-3">Questions</p>
            <SortableFormFields
              fields={fields as FormFieldItem[]}
              onChange={(next) => setFields(next as FormField[])}
              onAdd={addField}
            />
          </div>
        </div>
      </Modal>

      {orgId && (
        <FormSignersModal
          orgId={orgId}
          formId={signersFormId}
          timeZone={orgTimeZone}
          onClose={() => setSignersFormId(null)}
          onExport={() => {
            const f = forms.find((x) => x.id === signersFormId);
            if (f) void exportResponses(f);
          }}
        />
      )}

      {/* Preview modal */}
      <Modal
        open={!!previewForm}
        onClose={() => setPreviewForm(null)}
        title={previewForm?.title ?? ""}
        size="md"
        footer={
          <div className="flex gap-2 w-full">
            {previewForm && (
              <Button variant="secondary" icon={<Download size={14} />} onClick={() => exportResponses(previewForm)}>
                Export CSV
              </Button>
            )}
            <Button onClick={() => setPreviewForm(null)} className="ml-auto">Close preview</Button>
          </div>
        }
      >
        {previewForm && (
          <div className="space-y-4">
            {previewForm.description && <p className="text-sm text-muted-foreground">{previewForm.description}</p>}
            {previewForm.fields.map((field) => (
              <div key={field.id} className="flex flex-col gap-1.5">
                <label className="text-sm font-medium">
                  {field.label}
                  {field.required && <span className="text-red-500 ml-1">*</span>}
                </label>
                {field.type === "textarea" ? (
                  <textarea className="min-h-[80px] w-full rounded-lg border border-border bg-background px-3 py-2 text-sm resize-none" placeholder={field.placeholder} disabled />
                ) : field.type === "checkbox" ? (
                  <label className="flex items-center gap-2"><input type="checkbox" disabled /><span className="text-sm">I agree</span></label>
                ) : field.type === "signature" ? (
                  <SignaturePad value="" onChange={() => {}} disabled />
                ) : field.type === "select" ? (
                  <select className="h-9 rounded-lg border border-border bg-background px-3 text-sm" disabled>
                    {field.options?.map((o) => <option key={o}>{o}</option>)}
                  </select>
                ) : (
                  <input type={field.type} className="h-9 rounded-lg border border-border bg-background px-3 text-sm" placeholder={field.placeholder} disabled />
                )}
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
