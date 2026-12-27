import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/api/errors";
import { loadDuesTotals } from "@/lib/finance-totals";
import { isPlatformAdminUser } from "@/lib/platform-admin";
import {
  isMissingPlatformPlanColumn,
  PLATFORM_PLAN_MIGRATION_HINT,
} from "@/lib/platform-plan-columns";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !isPlatformAdminUser(user)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const service = await createServiceClient();

  const [orgRes, membersRes, eventsRes, incidentsRes, dues, campaignsRes] = await Promise.all([
    service.from("organizations").select("*").eq("id", orgId).single(),
    service.from("member_profiles").select("id, membership_status").eq("org_id", orgId),
    service.from("events").select("id, title, starts_at, status").eq("org_id", orgId).order("starts_at", { ascending: false }).limit(5),
    service.from("incident_reports").select("id, severity, status, created_at").eq("org_id", orgId).order("created_at", { ascending: false }).limit(5),
    loadDuesTotals(service, orgId).catch((error: unknown) => ({ error })),
    service.from("philanthropy_campaigns").select("title, raised_amount, goal_amount, is_active").eq("org_id", orgId),
  ]);

  if (orgRes.error || !orgRes.data) {
    return NextResponse.json({ error: "Organization not found" }, { status: 404 });
  }

  if ("error" in dues) return dbError(dues.error, { where: "platform-admin.org.dues" });

  const members = membersRes.data ?? [];

  const settings = (orgRes.data.settings ?? {}) as Record<string, unknown>;

  return NextResponse.json({
    org: orgRes.data,
    suspended: Boolean(settings.platform_suspended),
    stats: {
      members: members.length,
      activeMembers: members.filter((m) => m.membership_status === "active").length,
      events: eventsRes.data?.length ?? 0,
      openIncidents: (incidentsRes.data ?? []).filter((i) => i.status === "open").length,
      duesCollected: dues.collected,
      philanthropyRaised: (campaignsRes.data ?? []).reduce((s, c) => s + Number(c.raised_amount ?? 0), 0),
    },
    recentEvents: eventsRes.data ?? [],
    recentIncidents: incidentsRes.data ?? [],
    campaigns: campaignsRes.data ?? [],
  });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !isPlatformAdminUser(user)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json();
  const { orgId, platformSuspended, platformPlan, platformPlanStatus } = body;
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const service = await createServiceClient();
  const { data: org } = await service.from("organizations").select("settings").eq("id", orgId).single();
  if (!org) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const prev = (org.settings ?? {}) as Record<string, unknown>;
  const updates: Record<string, unknown> = { ...prev };
  if (platformSuspended !== undefined) updates.platform_suspended = Boolean(platformSuspended);

  const orgUpdates: Record<string, unknown> = { settings: updates };
  if (platformPlan !== undefined) orgUpdates.platform_plan = platformPlan;
  if (platformPlanStatus !== undefined) orgUpdates.platform_plan_status = platformPlanStatus;

  const { data, error } = await service
    .from("organizations")
    .update(orgUpdates)
    .eq("id", orgId)
    .select()
    .single();

  if (isMissingPlatformPlanColumn(error) && (platformPlan !== undefined || platformPlanStatus !== undefined)) {
    return NextResponse.json({ error: PLATFORM_PLAN_MIGRATION_HINT }, { status: 503 });
  }
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await service.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: platformSuspended ? "platform_org_suspended" : "platform_org_updated",
    resource_type: "organizations",
    resource_id: orgId,
    metadata: { platformSuspended, platformPlan, platformPlanStatus },
  });

  return NextResponse.json({ org: data });
}
