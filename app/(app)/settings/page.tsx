"use client";

import { useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { LogOut, Shield } from "lucide-react";
import toast from "react-hot-toast";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import {
  Button, Card, CardHeader,
  PageHeader, Tabs,
} from "@/components/ui";
import { OrgProfileForm, type OrgProfileFormData } from "@/components/settings/org-profile-form";
import { useOrg } from "@/hooks/use-org";
import { InviteCodeCard } from "@/components/settings/invite-code-card";
import { MemberRolesPanel, type OrgMemberWithProfile } from "@/components/settings/member-roles-panel";
import { IntegrationsHub } from "@/components/integrations/integrations-hub";
import { IntegrationKeysStatusPanel } from "@/components/integrations/integration-keys-status-panel";
import { PlatformKeysPanel } from "@/components/platform-admin/platform-keys-panel";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { SidebarEditorPanel } from "@/components/layout/sidebar-editor-panel";
import { getProductId } from "@/lib/org-product";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";

export default function SettingsPage() {
  const supabase = createClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { orgId, role: myRole, orgType } = useOrg();
  const { count: unreadCount } = useUnreadNotifications();
  const [tab, setTab] = useState(() => searchParams.get("tab") ?? "profile");
  const [org, setOrg] = useState<Record<string, unknown> | null>(null);
  const [members, setMembers] = useState<OrgMemberWithProfile[]>([]);
  const [saving, setSaving] = useState(false);
  const [platformAdmin, setPlatformAdmin] = useState(false);

  const [orgForm, setOrgForm] = useState<OrgProfileFormData>({
    name: "", campus: "", councilOrLeague: "", contactEmail: "",
    privacy: "private", primaryColor: "#004225", secondaryColor: "#0B1F3A",
    universityId: "", greekAffiliationId: "",
  });

  useEffect(() => {
    const requestedTab = searchParams.get("tab");
    if (requestedTab) setTab(requestedTab);
  }, [searchParams]);

  useEffect(() => {
    fetch("/api/platform-admin/check")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => setPlatformAdmin(Boolean(data?.ok)))
      .catch(() => setPlatformAdmin(false));
  }, []);

  useEffect(() => {
    if (!orgId) return;
    void (async () => {
      const res = await fetch(`/api/org/settings?org_id=${encodeURIComponent(orgId)}`);
      if (!res.ok) return;
      const { org: orgData, members: membersData } = await res.json();
      if (!orgData) return;
      setOrg(orgData as Record<string, unknown>);
      const settings = ((orgData.settings ?? {}) as Record<string, unknown>);
      setOrgForm({
        name: String(orgData.name ?? ""),
        campus: String(orgData.campus ?? ""),
        councilOrLeague: String(orgData.council_or_league ?? ""),
        contactEmail: String(orgData.contact_email ?? ""),
        privacy: String(orgData.privacy ?? "private"),
        primaryColor: String(orgData.primary_color ?? "#004225"),
        secondaryColor: String(orgData.secondary_color ?? "#0B1F3A"),
        universityId: String(settings.university_id ?? ""),
        greekAffiliationId: String(settings.greek_affiliation_id ?? ""),
      });
      setMembers((membersData ?? []) as OrgMemberWithProfile[]);
    })();
  }, [orgId]);

  const isAdmin = ["owner", "president", "advisor"].includes(String(myRole));
  const activeMembers = members.filter((m) => m.status !== "removed");
  const product = orgType ? getProductId(orgType) : "greek";

  async function saveOrgProfile() {
    if (!orgId) return;
    setSaving(true);
    const res = await fetch("/api/org/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        name: orgForm.name,
        campus: orgForm.campus,
        councilOrLeague: orgForm.councilOrLeague,
        contactEmail: orgForm.contactEmail,
        privacy: orgForm.privacy,
        primaryColor: orgForm.primaryColor,
        secondaryColor: orgForm.secondaryColor,
        universityId: orgForm.universityId,
        greekAffiliationId: orgForm.greekAffiliationId,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error((err as { error?: string }).error ?? "Failed to save");
      return;
    }
    const { org: updated } = await res.json();
    toast.success("Settings saved");
    setOrg(updated as Record<string, unknown>);
    if (updated) {
      const settings = ((updated.settings ?? {}) as Record<string, unknown>);
      setOrgForm((prev) => ({
        ...prev,
        primaryColor: String(updated.primary_color ?? prev.primaryColor),
        secondaryColor: String(updated.secondary_color ?? prev.secondaryColor),
        universityId: String(settings.university_id ?? prev.universityId),
        greekAffiliationId: String(settings.greek_affiliation_id ?? prev.greekAffiliationId),
      }));
    }
    router.refresh();
  }

  async function copyInviteCode() {
    if (!org?.invite_code) return;
    await navigator.clipboard.writeText(String(org.invite_code));
    toast.success("Invite code copied!");
  }

  async function regenerateInviteCode() {
    if (!orgId || !isAdmin) return;
    const res = await fetch("/api/org/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, regenerateInviteCode: true }),
    });
    if (!res.ok) {
      toast.error("Failed to regenerate code");
      return;
    }
    const { org: updated } = await res.json();
    setOrg(updated as Record<string, unknown>);
    toast.success("New invite code generated");
  }

  async function sendInvite(email: string, role: string) {
    if (!orgId) return;
    const res = await fetch("/api/members/invite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, email, role }),
    });
    if (res.ok) {
      toast.success(`Invite sent to ${email}`);
    } else {
      toast.error("Failed to send invite");
    }
  }

  async function patchMembership(memberId: string, patch: { role?: string; status?: string }) {
    if (!orgId) return false;
    const res = await fetch("/api/org/memberships", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, memberId, ...patch }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      toast.error(err?.error ?? "Update failed");
      return false;
    }
    const updated = await res.json();
    setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, ...updated } : m)));
    return true;
  }

  async function approveMember(memberId: string) {
    if (await patchMembership(memberId, { status: "active" })) toast.success("Member approved");
  }

  async function changeRole(memberId: string, newRole: string) {
    if (await patchMembership(memberId, { role: newRole })) toast.success("Role updated");
  }

  async function removeMember(memberId: string) {
    if (!confirm("Remove this member from the organization?")) return;
    if (await patchMembership(memberId, { status: "removed" })) {
      setMembers((prev) => prev.filter((m) => m.id !== memberId));
      toast.success("Member removed");
    }
  }

  async function signOut() {
    await supabase.auth.signOut();
    router.push("/login");
  }

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      <PageHeader title="Settings" description="Manage organization profile, members, and integrations" />

      <Tabs
        tabs={[
          { id: "profile", label: "Organization" },
          { id: "members", label: "Members", count: activeMembers.length },
          { id: "navigation", label: "Navigation" },
          { id: "integrations", label: "Integrations" },
          ...(isAdmin || platformAdmin ? [{ id: "keys", label: "API keys" }] : []),
          { id: "danger", label: "Danger zone" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "profile" && (
        <div className="space-y-4">
          {isAdmin && Boolean(org?.platform_plan) && (
            <Card padding="sm">
              <p className="text-xs text-muted-foreground uppercase font-semibold mb-1">TouseOS plan</p>
              <p className="text-sm font-medium capitalize">
                {String(org?.platform_plan)} · {String(org?.platform_plan_status ?? "active")}
              </p>
            </Card>
          )}
          <OrgProfileForm
            form={orgForm}
            org={org}
            isAdmin={isAdmin}
            saving={saving}
            onChange={(updates) => setOrgForm({ ...orgForm, ...updates })}
            onSave={saveOrgProfile}
          />
          <InviteCodeCard
            inviteCode={org?.invite_code ? String(org.invite_code) : null}
            isAdmin={isAdmin}
            onCopy={copyInviteCode}
            onRegenerate={regenerateInviteCode}
          />
        </div>
      )}

      {tab === "members" && (
        <MemberRolesPanel
          members={members}
          isAdmin={isAdmin}
          onApprove={approveMember}
          onChangeRole={changeRole}
          onRemove={removeMember}
          onInvite={sendInvite}
        />
      )}

      {tab === "navigation" && (
        <div className="ds-page-stack max-w-3xl">
          <SidebarEditorPanel product={product} unreadCount={unreadCount} />
        </div>
      )}

      {tab === "integrations" && (
        <div className="ds-page-stack max-w-3xl">
          <Card>
            <CardHeader title="Appearance" description="Light and dark mode for the workspace" />
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <ThemeToggle />
              <p className="type-small" style={{ margin: 0 }}>Toggle theme (also in sidebar on desktop)</p>
            </div>
          </Card>
          <IntegrationsHub
            orgId={orgId}
            stripeAccountId={org?.stripe_account_id ? String(org.stripe_account_id) : null}
            role={myRole}
          />
        </div>
      )}

      {tab === "keys" && (isAdmin || platformAdmin) && (
        <div className="ds-page-stack max-w-3xl">
          <Card padding="sm">
            <p className="text-sm text-muted-foreground">
              For local dev, put all keys in one file: <code className="text-xs bg-surface-2 px-1.5 py-0.5 rounded">config/keys/keys.env</code>
              {" "}(copy from <code className="text-xs bg-surface-2 px-1.5 py-0.5 rounded">config/keys/keys.env.example</code>).
              Run <code className="text-xs bg-surface-2 px-1.5 py-0.5 rounded">npm run keys:check</code> to validate.
            </p>
          </Card>
          {platformAdmin ? (
            <PlatformKeysPanel />
          ) : (
            <IntegrationKeysStatusPanel role={myRole} />
          )}
        </div>
      )}

      {tab === "danger" && (
        <div className="space-y-4">
          <Card>
            <CardHeader title="Sign out" icon={<LogOut size={16} />} />
            <p className="text-sm text-muted-foreground mb-3">Sign out of your TouseOS account on this device.</p>
            <Button variant="secondary" icon={<LogOut size={14} />} onClick={signOut}>Sign out</Button>
          </Card>

          {isAdmin && (
            <Card className="border-red-200 dark:border-red-900">
              <CardHeader title="Danger zone" description="Irreversible actions. Proceed carefully." icon={<Shield size={16} className="text-red-500" />} />
              <div className="space-y-3">
                <div className="flex items-center justify-between p-3 rounded-lg border border-red-200 dark:border-red-900">
                  <div>
                    <p className="text-sm font-medium text-foreground">Archive organization</p>
                    <p className="text-xs text-muted-foreground">Hides the org from member view. Data is preserved.</p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      if (!orgId || !confirm("Archive this organization? Members will lose access until restored.")) return;
                      const res = await fetch("/api/org/settings", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          orgId,
                          settingsPatch: {
                            archived: true,
                            archived_at: new Date().toISOString(),
                          },
                        }),
                      });
                      if (!res.ok) toast.error("Failed to archive");
                      else {
                        toast.success("Organization archived");
                        router.push("/onboarding");
                      }
                    }}
                  >
                    Archive
                  </Button>
                </div>
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
