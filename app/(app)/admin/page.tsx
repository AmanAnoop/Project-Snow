import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadActiveMembershipServer } from "@/lib/active-org-membership-server";
import {
  Alert, Badge, Card, CardHeader, PageHeader, StatCard,
} from "@/components/ui";
import {
  Activity, Building, DollarSign, Eye,
  Shield, TrendingUp, Users, Zap,
} from "lucide-react";
import { formatCurrency, formatDate, timeAgo, orgTypeLabel } from "@/lib/utils";
import { loadFinanceSnapshot } from "@/lib/metrics/finance";
import { loadOrgMetrics } from "@/lib/metrics/org";
import { EVENT_STATUS_COLOR, EVENT_STATUS_LABEL, eventStatus } from "@/lib/status";
import { isAnthropicReady } from "@/lib/anthropic";
import { isTwilioConfigured } from "@/lib/integrations";
import { AccountRequestsOwner } from "@/components/account/account-requests-owner";
import Link from "next/link";

export const metadata = { title: "Admin Dashboard" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/onboarding");

  // Check if owner/admin
  const activeMembership = await loadActiveMembershipServer(user.id);
  if (!activeMembership) redirect("/onboarding");

  const role = String(activeMembership.role);
  // The admin dashboard follows the shared manage_org_settings permission
  // (owner, president, vice president, advisor, and any seat that holds it).
  const { data: canManageSettings } = await supabase.rpc("has_permission", {
    p_org_id: activeMembership.orgId,
    p_permission: "manage_org_settings",
  });
  const isOrgAdmin = canManageSettings === true;

  if (!isOrgAdmin) {
    return (
      <div className="space-y-4">
        <PageHeader title="Admin Dashboard" />
        <Alert type="warning" title="Access restricted" description="The admin dashboard is for chapter leaders who manage chapter settings." />
      </div>
    );
  }

  const orgId = activeMembership.orgId;
  const { data: orgRow } = await supabase.from("organizations").select("*").eq("id", orgId).single();
  const org = (orgRow ?? {}) as Record<string, unknown>;

  // Every number here comes from the shared metrics layer, the same one
  // Home, Dues and Health read.
  const [membersRes, eventsRes, auditRes, finance, metrics, aiReady] = await Promise.all([
    supabase.from("member_profiles").select("id, full_name, membership_status, payment_status, role, created_at").eq("org_id", orgId).not("membership_status", "in", "(pending_invite,removed)").order("full_name"),
    supabase.from("events").select("id, title, starts_at, ends_at, status, type").eq("org_id", orgId).order("starts_at", { ascending: false }).limit(5),
    supabase.from("audit_logs").select("*").eq("org_id", orgId).order("created_at", { ascending: false }).limit(20),
    loadFinanceSnapshot(supabase, orgId),
    loadOrgMetrics(supabase, orgId),
    isAnthropicReady(),
  ]);
  const twilioReady = isTwilioConfigured();

  const members = membersRes.data ?? [];
  const events = eventsRes.data ?? [];
  const auditLogs = auditRes.data ?? [];

  const totalCollected = finance.summary.collected;
  const totalExpected = finance.summary.charged;
  const pendingReimbs = metrics.reimbursementsPending;
  const pendingTasks = metrics.tasksOpen;


  const STATUS_DISTRIBUTION = members.reduce<Record<string, number>>((acc, m: Record<string, unknown>) => {
    const s = String(m.membership_status ?? "active");
    acc[s] = (acc[s] ?? 0) + 1;
    return acc;
  }, {});

  const AUDIT_ACTION_COLOR: Record<string, string> = {
    member_created: "blue",
    member_invited: "blue",
    event_created: "green",
    charge_created: "yellow",
    payment_received: "green",
    mass_sms_sent: "orange",
    reimbursement_submitted: "yellow",
    reimbursement_approved: "green",
    reimbursement_paid: "green",
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Shield size={16} className="text-greek-600" />
            <span className="text-xs font-medium text-greek-600">Admin</span>
          </div>
          <h1 className="text-2xl font-bold text-foreground">{String(org.name)}</h1>
          <p className="text-sm text-muted-foreground capitalize">{orgTypeLabel(String(org.type))} · {String(org.campus ?? "Campus")} · Role: {role.replace("_", " ")}</p>
        </div>
        <Badge label={String(org.privacy)} color={org.privacy === "public" ? "green" : "gray"} />
      </div>

      {/* Key stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard title="Active members" value={metrics.membersActive} delta={`${metrics.rosterTotal} on roster`} icon={<Users size={18} />} />
        <StatCard title="Dues collected" value={formatCurrency(totalCollected)} delta={finance.summary.collectionRate != null ? `${finance.summary.collectionRate}% of ${formatCurrency(totalExpected)}` : "No charges yet"} deltaType="up" icon={<DollarSign size={18} />} />
        <StatCard title="Pending reimbursements" value={pendingReimbs} deltaType={pendingReimbs > 0 ? "down" : "neutral"} icon={<TrendingUp size={18} />} />
        <StatCard title="Open tasks" value={pendingTasks} icon={<Activity size={18} />} />
      </div>

      {["owner", "president"].includes(role) && (
        <Card>
          <CardHeader
            title="Seats and handoffs"
            description="Invite an officer to one seat, or hand seats to the next officers on a chosen date."
            action={<Link href="/admin/seats" className="text-sm text-greek-600 hover:underline">Open</Link>}
          />
        </Card>
      )}

      {role === "owner" && <AccountRequestsOwner orgId={orgId} />}

      <div className="grid lg:grid-cols-3 gap-5">
        {/* Organization profile */}
        <Card>
          <CardHeader title="Organization profile" icon={<Building size={16} />} />
          <div className="space-y-2">
            {[
              { label: "Type", value: orgTypeLabel(String(org.type)) },
              { label: "Campus", value: org.campus ?? "—" },
              { label: "Council/League", value: org.council_or_league ?? "—" },
              { label: "Contact email", value: org.contact_email ?? "—" },
              { label: "Invite code", value: org.invite_code },
              { label: "Privacy", value: org.privacy },
              { label: "Stripe connected", value: org.stripe_account_id ? "Yes" : "Not connected" },
              { label: "Created", value: formatDate(String(org.created_at)) },
            ].map(({ label, value }) => (
              <div key={label} className="flex items-center justify-between py-1 border-b border-border last:border-0">
                <span className="text-xs text-muted-foreground">{label}</span>
                <span className="text-xs font-medium">{String(value ?? "—")}</span>
              </div>
            ))}
          </div>
        </Card>

        {/* Member breakdown */}
        <Card>
          <CardHeader title="Member breakdown" icon={<Users size={16} />} />
          <div className="space-y-3">
            <div>
              <p className="text-xs text-muted-foreground mb-2 font-medium">By status</p>
              {Object.entries(STATUS_DISTRIBUTION).map(([status, count]) => (
                <div key={status} className="flex items-center justify-between py-1">
                  <span className="text-xs capitalize">{status.replace(/_/g, " ")}</span>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 rounded-full bg-surface-2 w-16">
                      <div className="h-full rounded-full bg-greek-500" style={{ width: `${Math.round((count / members.length) * 100)}%` }} />
                    </div>
                    <span className="text-xs font-medium w-4 text-right">{count}</span>
                  </div>
                </div>
              ))}
            </div>
            <div>
              <p className="text-xs text-muted-foreground mb-2 font-medium">By payment</p>
              {[
                { label: "Paid up", count: Math.max(0, metrics.rosterTotal - finance.summary.membersOwing), color: "bg-green-500" },
                { label: "Owe, not yet due", count: finance.summary.membersOwing - finance.summary.membersOverdue, color: "bg-yellow-500" },
                { label: "Overdue", count: finance.summary.membersOverdue, color: "bg-red-500" },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between py-1">
                  <span className="text-xs">{item.label}</span>
                  <div className="flex items-center gap-2">
                    <div className={`w-2 h-2 rounded-full ${item.color}`} />
                    <span className="text-xs font-medium">{item.count}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Card>

        {/* Integrations */}
        <Card>
          <CardHeader title="Integrations" icon={<Zap size={16} />} />
          <div className="space-y-3">
            {[
              { name: "Supabase DB", status: "connected", desc: "Database, auth, storage, realtime" },
              { name: "Stripe", status: org.stripe_account_id ? "connected" : "not_connected", desc: "Payment processing" },
              { name: "Twilio SMS", status: twilioReady ? "configured" : "not_configured", desc: "Texts to recruits who agreed" },
              { name: "Anthropic (Claude)", status: aiReady ? "configured" : "not_configured", desc: "AI assistant, travel, forms, recruitment" },
              { name: "Supabase Storage", status: "connected", desc: "Photo & document storage" },
            ].map((integration) => (
              <div key={integration.name} className="flex items-start gap-3 p-2 rounded-lg border border-border">
                <div className={`w-2 h-2 rounded-full mt-1.5 flex-shrink-0 ${integration.status === "connected" || integration.status === "configured" ? "bg-green-500" : "bg-yellow-500"}`} />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium">{integration.name}</p>
                  <p className="text-[10px] text-muted-foreground">{integration.desc}</p>
                </div>
                <Badge label={integration.status.replace("_", " ")} color={integration.status.includes("connected") || integration.status === "configured" ? "green" : "yellow"} className="text-[10px]" />
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Recent events */}
      <Card>
        <CardHeader title="Recent events" icon={<Activity size={16} />} />
        <div className="space-y-2">
          {events.length === 0 ? (
            <p className="text-sm text-muted-foreground">No events yet.</p>
          ) : (
            events.map((e: Record<string, unknown>) => (
              <div key={String(e.id)} className="flex items-center gap-3 p-2 rounded-lg hover:bg-surface-1 transition-colors">
                <Badge label={String(e.type).replace(/_/g, " ")} color="blue" className="flex-shrink-0" />
                <p className="text-sm flex-1">{String(e.title)}</p>
                <span className="text-xs text-muted-foreground flex-shrink-0">{formatDate(String(e.starts_at), "MMM d, yyyy", activeMembership.orgTimeZone)}</span>
                {(() => {
                  const st = eventStatus({ starts_at: String(e.starts_at), ends_at: e.ends_at ? String(e.ends_at) : null, status: e.status ? String(e.status) : null });
                  return <Badge label={EVENT_STATUS_LABEL[st]} color={EVENT_STATUS_COLOR[st]} />;
                })()}
              </div>
            ))
          )}
        </div>
      </Card>

      {/* Audit log */}
      <Card>
        <CardHeader title="Audit log" description="Sensitive actions tracked for compliance" icon={<Eye size={16} />} />
        <div className="space-y-1">
          {auditLogs.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">No audit log entries yet.</p>
          ) : (
            auditLogs.map((log: Record<string, unknown>) => (
              <div key={String(log.id)} className="flex items-center gap-3 py-2 border-b border-border last:border-0">
                <div className="w-2 h-2 rounded-full flex-shrink-0" style={{
                  background: AUDIT_ACTION_COLOR[String(log.action)] === "green" ? "#22c55e" :
                    AUDIT_ACTION_COLOR[String(log.action)] === "blue" ? "#3b82f6" :
                    AUDIT_ACTION_COLOR[String(log.action)] === "orange" ? "#f97316" : "#eab308",
                }} />
                <div className="flex-1 min-w-0">
                  <span className="text-xs font-mono text-foreground">{String(log.action)}</span>
                  {Boolean(log.actor_name) && <span className="text-xs text-muted-foreground ml-2">by {String(log.actor_name)}</span>}
                </div>
                <span className="text-xs text-muted-foreground flex-shrink-0">{timeAgo(String(log.created_at))}</span>
              </div>
            ))
          )}
        </div>
      </Card>
    </div>
  );
}
