"use client";

import { useState, useEffect } from "react";
import { LeaveRequestsCard } from "@/components/account/leave-requests-card";
import { KeyRound, Mail, Shield, X } from "lucide-react";
import toast from "react-hot-toast";
import { toastResponseError } from "@/lib/client/mutate";
import { createClient } from "@/lib/supabase/client";
import { useOrg } from "@/hooks/use-org";
import { Alert, Button, Card, CardHeader, Input, useConfirm } from "@/components/ui";
import { ROLE_LABELS } from "@/lib/permissions";
import { PushSettingsPanel } from "@/components/notifications/push-settings-panel";
import { NotificationPreferencesForm } from "@/components/notifications/notification-preferences-form";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationPreferences,
} from "@/lib/notification-preferences";
import { usePushNotifications } from "@/hooks/use-push-notifications";
import { useSignOut } from "@/hooks/use-sign-out";

export type AccountSection = "security" | "notifications" | "orgs";

/**
 * Sign-in, notification and membership settings. Rendered as tabs of the
 * single profile page (`/profile`); `/account` redirects there.
 */
export function AccountSettings({ section }: { section: AccountSection }) {
  const confirm = useConfirm();
  const supabase = createClient();
  const { orgId } = useOrg();
  const [userId, setUserId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [emailForm, setEmailForm] = useState({ email: "" });
  const [passwordForm, setPasswordForm] = useState({ password: "", confirm: "" });
  const [channels, setChannels] = useState({ email: true, sms: true, push: false });
  const [preferences, setPreferences] = useState<NotificationPreferences>(DEFAULT_NOTIFICATION_PREFERENCES);
  const push = usePushNotifications();
  const signOutHere = useSignOut();
  const [signingOut, setSigningOut] = useState(false);

  const [orgMemberships, setOrgMemberships] = useState<Array<{
    id: string; role: string; status: string; joined_at: string;
    org: { name: string; type: string; campus: string | null };
  }>>([]);

  const [currentUserEmail, setCurrentUserEmail] = useState("");

  useEffect(() => {
    async function init() {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      setUserId(user.id);
      setCurrentUserEmail(user.email ?? "");
      setEmailForm({ email: user.email ?? "" });

      const q = orgId ? `?org_id=${encodeURIComponent(orgId)}` : "";
      const res = await fetch(`/api/account${q}`);
      if (!res.ok) return;
      const data = await res.json();

      setOrgMemberships((data.memberships ?? []).map((m: Record<string, unknown>) => ({
        id: String(m.id),
        role: String(m.role),
        status: String(m.status),
        joined_at: String(m.joined_at),
        org: m.org as { name: string; type: string; campus: string | null },
      })));

      setChannels({
        email: Boolean(data.profile?.notificationEmail ?? true),
        sms: Boolean(data.profile?.notificationSms ?? true),
        push: Boolean(data.profile?.notificationPush ?? false),
      });
      setPreferences(data.profile?.notificationPreferences ?? DEFAULT_NOTIFICATION_PREFERENCES);
    }
    init();
  }, [supabase, orgId]);

  async function changeEmail() {
    if (!emailForm.email || emailForm.email === currentUserEmail) return;
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ email: emailForm.email });
    if (error) {
      setSaving(false);
      toast.error(error.message);
      return;
    }
    const syncRes = await fetch("/api/account", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberEmail: emailForm.email }),
    });
    setSaving(false);
    if (!syncRes.ok) {
      const err = await syncRes.json().catch(() => ({}));
      toast.error(
        (err as { error?: string }).error
          ?? "Email updated in sign-in, but chapter roster email could not be synced.",
      );
      return;
    }
    toast.success("Check your new email address to confirm the change.");
    setCurrentUserEmail(emailForm.email);
  }

  async function changePassword() {
    if (!passwordForm.password || passwordForm.password !== passwordForm.confirm) {
      toast.error("Passwords must match");
      return;
    }
    if (passwordForm.password.length < 8) {
      toast.error("Password must be at least 8 characters");
      return;
    }
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password: passwordForm.password });
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Password changed successfully");
    setPasswordForm({ password: "", confirm: "" });
  }

  async function saveNotifications() {
    if (!userId) return;
    setSaving(true);
    const res = await fetch("/api/account", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        notificationEmail: channels.email,
        notificationSms: channels.sms,
        notificationPush: channels.push,
        notificationPreferences: preferences,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      void toastResponseError(res, "Failed to save preferences");
      return;
    }
    toast.success("Notification preferences saved");
  }

  async function handlePushChannelChange(enabled: boolean) {
    if (enabled) {
      const ok = await push.enablePush();
      if (ok) setChannels((c) => ({ ...c, push: true }));
    } else {
      const ok = await push.disablePush();
      if (ok) setChannels((c) => ({ ...c, push: false }));
    }
  }

  async function leaveOrg(membershipId: string) {
    if (!(await confirm({ title: "Leave this organization?", description: "You can come back with an invite code.", confirmLabel: "Leave", danger: true }))) return;
    const res = await fetch("/api/account", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leaveMembershipId: membershipId }),
    });
    if (!res.ok) {
      void toastResponseError(res, "Failed to leave org");
      return;
    }
    setOrgMemberships((prev) => prev.filter((m) => m.id !== membershipId));
    toast.success("Left organization");
  }


  return (
    <>
      {section === "security" && (
        <div className="space-y-4">
          <Card>
            <CardHeader title="Email address" icon={<Mail size={16} />} />
            <Input label="Email" type="email" value={emailForm.email} onChange={(e) => setEmailForm({ email: e.target.value })} />
            {emailForm.email !== currentUserEmail && (
              <Alert type="info" title="A confirmation link will be sent to your new email address." className="mt-3" />
            )}
            <Button onClick={changeEmail} loading={saving} disabled={!emailForm.email || emailForm.email === currentUserEmail} className="mt-3">
              Update email
            </Button>
          </Card>

          <Card>
            <CardHeader title="Password" icon={<KeyRound size={16} />} />
            <div className="space-y-3">
              <Input label="New password" type="password" placeholder="8+ characters" value={passwordForm.password} onChange={(e) => setPasswordForm({ ...passwordForm, password: e.target.value })} />
              <Input label="Confirm password" type="password" placeholder="Repeat password" value={passwordForm.confirm} onChange={(e) => setPasswordForm({ ...passwordForm, confirm: e.target.value })} />
            </div>
            <Button onClick={changePassword} loading={saving} disabled={!passwordForm.password} className="mt-3">Change password</Button>
          </Card>

          <LeaveRequestsCard />

          <Card className="border-red-200 dark:border-red-900">
            <CardHeader title="Security" icon={<Shield size={16} className="text-red-500" />} />
            <p className="text-sm text-muted-foreground mb-3">Signs you out and stops alerts on every device, this one included.</p>
            <Button variant="secondary" loading={signingOut} onClick={async () => {
              setSigningOut(true);
              if (!(await signOutHere("/login", { everywhere: true }))) setSigningOut(false);
            }}>Sign out all devices</Button>
          </Card>
        </div>
      )}

      {section === "notifications" && (
        <div className="space-y-4">
          <PushSettingsPanel compact />
          <NotificationPreferencesForm
            preferences={preferences}
            channels={channels}
            onChannelChange={(key, value) => {
              if (key === "push") {
                handlePushChannelChange(value);
              } else {
                setChannels({ ...channels, [key]: value });
              }
            }}
            onPreferenceChange={(key, value) => setPreferences({ ...preferences, [key]: value })}
            onSave={saveNotifications}
            saving={saving}
          />
        </div>
      )}

      {section === "orgs" && (
        <div className="space-y-3">
          {orgMemberships.length === 0 ? (
            <Card>
              <p className="text-center text-muted-foreground py-6">Not a member of any organizations yet.</p>
            </Card>
          ) : (
            orgMemberships.map((m) => (
              <Card key={m.id} padding="sm">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-greek-50 dark:bg-greek-950/30 flex items-center justify-center text-greek-700 font-bold flex-shrink-0">
                    {m.org.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-sm">{m.org.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {m.org.campus ?? ""} · {ROLE_LABELS[m.role as keyof typeof ROLE_LABELS] ?? m.role}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <div className={`w-2 h-2 rounded-full ${m.status === "active" ? "bg-green-500" : "bg-yellow-500"}`} />
                    <button aria-label="Leave organization"
                      onClick={() => leaveOrg(m.id)}
                      className="p-1 text-muted-foreground hover:text-red-500"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              </Card>
            ))
          )}
          <p className="text-xs text-center text-muted-foreground">
            To join another organization, go to{" "}
            <a href="/onboarding" className="text-greek-600 hover:underline">Onboarding</a> and enter an invite code.
          </p>
        </div>
      )}
    </>
  );
}
