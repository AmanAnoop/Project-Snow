"use client";

import { useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { LogOut } from "lucide-react";
import toast from "react-hot-toast";
import { toastResponseError } from "@/lib/client/mutate";
import { useRouter } from "next/navigation";
import {
  Badge, Button, PageHeader, Section, Tabs, useConfirm
} from "@/components/ui";
import { OrgProfileForm, type OrgProfileFormData } from "@/components/settings/org-profile-form";
import { useOrg } from "@/hooks/use-org";
import { usePermissions } from "@/hooks/use-permissions";
import { InviteCodeCard } from "@/components/settings/invite-code-card";
import { MemberRolesPanel, type OrgMemberWithProfile } from "@/components/settings/member-roles-panel";
import { PositionsPanel } from "@/components/settings/positions-panel";
import { IntegrationsHub } from "@/components/integrations/integrations-hub";
import { IntegrationKeysStatusPanel } from "@/components/integrations/integration-keys-status-panel";
import { PlatformKeysPanel } from "@/components/platform-admin/platform-keys-panel";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { SidebarEditorPanel } from "@/components/layout/sidebar-editor-panel";
import { getProductId } from "@/lib/org-product";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import { useSignOut } from "@/hooks/use-sign-out";

export default function SettingsPage() {
  const confirm = useConfirm();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { orgId, role: myRole, orgType } = useOrg();
  const permissions = usePermissions();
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
  // Chapter settings use the shared manage_org_settings permission, the same
  // check as the server and the database (migration 105), so seats count.
  // Member roles keep the narrower isAdmin check above; the invite code has its own permission.
  const canEditSettings = !permissions.loading && permissions.can("manage_org_settings");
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
    toast.success("Invite code copied");
  }

  async function regenerateInviteCode() {
    if (!orgId || !permissions.can("change_invite_code")) return;
    const res = await fetch("/api/org/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, regenerateInviteCode: true }),
    });
    if (!res.ok) {
      void toastResponseError(res, "Failed to regenerate code");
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
      void toastResponseError(res, "Failed to send invite");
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
    if (!(await confirm({ title: "Remove this member?", description: "They lose access to the organization. Their records stay.", confirmLabel: "Remove member", danger: true }))) return;
    if (await patchMembership(memberId, { status: "removed" })) {
      setMembers((prev) => prev.filter((m) => m.id !== memberId));
      toast.success("Member removed");
    }
  }

  const signOutHere = useSignOut();
  async function signOut() {
    await signOutHere();
  }

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      <PageHeader title="Settings" />

      <Tabs
        tabs={[
          { id: "profile", label: "Organization" },
          { id: "members", label: "Members", count: activeMembers.length },
          { id: "positions", label: "Positions" },
          { id: "navigation", label: "Navigation" },
          { id: "integrations", label: "Integrations" },
          ...(isAdmin || platformAdmin ? [{ id: "keys", label: "API keys" }] : []),
          { id: "danger", label: "Account" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "profile" && (
        <div className="space-y-4">
          {isAdmin && Boolean(org?.platform_plan) && (
            <div className="flex min-h-11 items-center justify-between gap-4 border-b border-border text-sm">
              <span className="text-muted">TouseOS plan</span>
              <span className="flex items-center gap-2 capitalize text-foreground">
                {String(org?.platform_plan)}
                <Badge label={String(org?.platform_plan_status ?? "active").replace(/^./, (c) => c.toUpperCase())} color={String(org?.platform_plan_status ?? "active") === "active" ? "green" : "yellow"} />
              </span>
            </div>
          )}
          <OrgProfileForm
            form={orgForm}
            org={org}
            isAdmin={canEditSettings}
            saving={saving}
            onChange={(updates) => setOrgForm({ ...orgForm, ...updates })}
            onSave={saveOrgProfile}
          />
          <InviteCodeCard
            inviteCode={org?.invite_code ? String(org.invite_code) : null}
            isAdmin={permissions.can("change_invite_code")}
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

      {tab === "positions" && <PositionsPanel isAdmin={isAdmin} />}

      {tab === "navigation" && (
        <div className="ds-page-stack max-w-3xl">
          <SidebarEditorPanel product={product} unreadCount={unreadCount} />
        </div>
      )}

      {tab === "integrations" && (
        <div className="ds-page-stack max-w-3xl">
          <Section title="Appearance">
            <div className="flex min-h-12 items-center justify-between gap-4 border-b border-border text-sm">
              <span className="text-foreground">Light or dark mode</span>
              <ThemeToggle />
            </div>
          </Section>
          <IntegrationsHub
            orgId={orgId}
            stripeAccountId={org?.stripe_account_id ? String(org.stripe_account_id) : null}
            role={myRole}
          />
        </div>
      )}

      {tab === "keys" && (isAdmin || platformAdmin) && (
        <div className="ds-page-stack max-w-3xl">
          {platformAdmin ? (
            <PlatformKeysPanel />
          ) : (
            <IntegrationKeysStatusPanel role={myRole} />
          )}
        </div>
      )}

      {tab === "danger" && (
        <div className="space-y-4">
          <Section title="This device">
            <div className="flex min-h-14 items-center justify-between gap-4 border-b border-border py-2">
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground">Sign out</span>
                <span className="block text-xs text-muted">You stay signed in on your other devices.</span>
              </span>
              <Button variant="secondary" size="sm" icon={<LogOut size={14} />} onClick={signOut}>Sign out</Button>
            </div>
          </Section>

          {isAdmin && (
            <Section title="Danger zone">
                <div className="flex min-h-14 items-center justify-between gap-4 border-b border-border py-2">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-foreground">Archive this chapter</span>
                    <span className="block text-xs text-muted">Members lose access until it is restored. Nothing is deleted.</span>
                  </span>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={async () => {
                      if (!orgId || !(await confirm({ title: "Archive this organization?", description: "Members lose access until it is restored. Nothing is deleted.", confirmLabel: "Archive it", danger: true }))) return;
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
                      if (!res.ok) void toastResponseError(res, "Failed to archive");
                      else {
                        toast.success("Organization archived");
                        router.push("/onboarding");
                      }
                    }}
                  >
                    Archive
                  </Button>
                </div>
            </Section>
          )}
        </div>
      )}
    </div>
  );
}
