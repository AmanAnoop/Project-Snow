"use client";

import { useState, useEffect, useCallback } from "react";
import { Plus, UserPlus } from "lucide-react";
import toast from "react-hot-toast";
import { toastResponseError } from "@/lib/client/mutate";
import { useOrg } from "@/hooks/use-org";
import {
  Badge, Button, Card, EmptyState, Input, Modal, PageHeader, Select, Textarea,
} from "@/components/ui";
import { can } from "@/lib/permissions";
import { isClubOrg } from "@/lib/utils";

interface Application {
  id: string;
  full_name: string;
  email: string | null;
  class_year: string | null;
  status: string;
  interests: string | null;
  notes: string | null;
  created_at: string;
}

interface EmailSetting {
  on: boolean;
  canChange: boolean;
  preview: Array<{ status: string; subject: string; text: string }>;
}

export default function ClubMembershipPage() {
  const { orgId, orgType, role } = useOrg();
  const [apps, setApps] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ fullName: "", email: "", classYear: "", interests: "", notes: "" });
  const [emails, setEmails] = useState<EmailSetting | null>(null);
  /** The dialog that shows what will be sent, before it is turned on. */
  const [previewing, setPreviewing] = useState(false);

  const load = useCallback(async (oid: string) => {
    setLoading(true);
    const res = await fetch(`/api/club/membership?org_id=${oid}`);
    const data = await res.json();
    if (res.ok) setApps(data);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!orgId) return;
    if (isClubOrg(orgType)) load(orgId);
    else setLoading(false);
  }, [orgId, orgType, load]);

  useEffect(() => {
    if (!orgId || !isClubOrg(orgType)) return;
    setEmails(null);
    fetch(`/api/club/membership/emails?org_id=${orgId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => setEmails(Array.isArray(body?.preview) ? body : null))
      .catch(() => setEmails(null));
  }, [orgId, orgType]);

  async function setApplicantEmails(on: boolean) {
    const res = await fetch("/api/club/membership/emails", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, on }),
    });
    if (!res.ok) { void toastResponseError(res, "That wasn't saved"); return; }
    setEmails((prev) => (prev ? { ...prev, on } : prev));
    setPreviewing(false);
    toast.success(on ? "Applicants will be emailed their decision" : "Applicants won't be emailed");
  }

  const canManage = can(role, "edit_roster");

  async function addApplication() {
    if (!orgId || !form.fullName) return;
    const res = await fetch("/api/club/membership", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, ...form, fullName: form.fullName }),
    });
    if (res.ok) {
      toast.success("Application added");
      setOpen(false);
      setForm({ fullName: "", email: "", classYear: "", interests: "", notes: "" });
      load(orgId);
    } else void toastResponseError(res, "Failed to add");
  }

  async function updateStatus(id: string, seen: string, status: string) {
    if (!orgId) return;
    const res = await fetch("/api/club/membership", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, orgId, seen, status }),
    });
    if (res.ok) {
      const { applicantTold } = await res.json();
      if (applicantTold === false) toast("Saved. We couldn't email the applicant, so let them know yourself.");
      else toast.success(applicantTold ? "Saved and the applicant was emailed" : "Status updated");
      load(orgId);
    } else {
      void toastResponseError(res, "Failed to update");
      // Someone else got there first: show what it says now.
      if (res.status === 409) load(orgId);
    }
  }

  if (!loading && orgType && !isClubOrg(orgType)) {
    return (
      <PageHeader title="Membership" description="Track applications and membership for your student organization." />
    );
  }

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Membership pipeline"
        description="Track applicants from info session through acceptance"
        action={
          canManage ? (
            <Button size="sm" className="bg-club-600 hover:bg-club-700 officer-touch" icon={<Plus size={14} />} onClick={() => setOpen(true)}>
              Add applicant
            </Button>
          ) : undefined
        }
      />

      {canManage && emails && (
        <Card padding="sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-sm">Email applicants their decision</p>
              <p className="text-xs text-muted-foreground">
                {emails.on ? "On: accepting, declining or waitlisting emails the applicant." : "Off: nothing is sent to applicants."}
                {!emails.canChange && " Someone who edits chapter settings can change this."}
              </p>
            </div>
            {emails.canChange && (
              <Button size="sm" variant="secondary" onClick={() => (emails.on ? setApplicantEmails(false) : setPreviewing(true))}>
                {emails.on ? "Turn off" : "Turn on"}
              </Button>
            )}
          </div>
        </Card>
      )}

      {loading ? (
        <div className="h-40 rounded-xl bg-surface-2 animate-pulse" />
      ) : apps.length === 0 ? (
        <EmptyState
          icon={<UserPlus size={24} />}
          title="No membership applications"
          description="Log interest form submissions or tabling sign-ups here."
          action={canManage ? <Button size="sm" onClick={() => setOpen(true)}>Add first applicant</Button> : undefined}
        />
      ) : (
        <div className="space-y-3">
          {apps.map((a) => (
            <Card key={a.id} padding="sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{a.full_name}</p>
                  <p className="text-xs text-muted-foreground">{a.email ?? "—"} · {a.class_year ?? "Year N/A"}</p>
                  {a.interests && <p className="text-sm mt-1">{a.interests}</p>}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge label={a.status} color={a.status === "accepted" ? "green" : a.status === "declined" ? "red" : "yellow"} />
                  {canManage && (
                    <Select
                      value={a.status}
                      onChange={(e) => updateStatus(a.id, a.status, e.target.value)}
                      options={[
                        { value: "applied", label: "Applied" },
                        { value: "interview", label: "Interview" },
                        { value: "accepted", label: "Accepted" },
                        { value: "waitlisted", label: "Waitlisted" },
                        { value: "declined", label: "Declined" },
                      ]}
                    />
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal open={previewing} onClose={() => setPreviewing(false)} title="What applicants will be sent" footer={<><Button variant="secondary" onClick={() => setPreviewing(false)}>Cancel</Button><Button className="bg-club-600 hover:bg-club-700" onClick={() => setApplicantEmails(true)}>Turn on</Button></>}>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Sent to the address on the application, when you change its status.</p>
          {emails?.preview.map((p) => (
            <div key={p.status} className="rounded-lg border border-border p-3">
              <p className="text-xs text-muted-foreground capitalize">{p.status}</p>
              <p className="text-sm font-semibold">{p.subject}</p>
              <p className="text-sm">{p.text}</p>
            </div>
          ))}
        </div>
      </Modal>

      <Modal open={open} onClose={() => setOpen(false)} title="New membership applicant" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button className="bg-club-600 hover:bg-club-700" onClick={addApplication}>Save</Button></>}>
        <div className="space-y-3">
          <Input label="Full name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
          <Input label="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Input label="Class year" placeholder="2027" value={form.classYear} onChange={(e) => setForm({ ...form, classYear: e.target.value })} />
          <Textarea label="Interests / why they want to join" value={form.interests} onChange={(e) => setForm({ ...form, interests: e.target.value })} />
          <Textarea label="Officer notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
