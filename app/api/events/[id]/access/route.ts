import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";

/**
 * One-night event access (migration 104): the President or owner names door
 * helpers, guest list helpers and incident helpers for one event. Access ends
 * six hours after the event. Sober monitors named on the risk checklist and
 * drivers on a trip linked to the event are offered first.
 */

const PERMISSIONS = ["scan_tickets", "manage_guest_lists", "manage_incidents"] as const;
const NAMERS = ["owner", "president"] as const;

const resolveOrgId = async ({ supabase, params }: { supabase: import("@supabase/supabase-js").SupabaseClient; params: { id: string } }) =>
  (await supabase.from("events").select("org_id").eq("id", params.id).maybeSingle()).data?.org_id;

function idsFrom(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export const GET = orgRoute(
  { params: z.object({ id: uuid }), roles: NAMERS, resolveOrgId },
  async ({ supabase, orgId, params }) => {
    const eventId = params.id;
    const [grants, people, checklists, trips] = await Promise.all([
      supabase
        .from("event_access_grants")
        .select("user_id, permission, expires_at, revoked_at")
        .eq("event_id", eventId)
        .is("revoked_at", null),
      supabase
        .from("member_profiles")
        .select("id, user_id, full_name, preferred_name")
        .eq("org_id", orgId)
        .not("user_id", "is", null)
        .order("full_name"),
      supabase.from("risk_checklists").select("metadata").eq("event_id", eventId),
      supabase.from("greek_travel_trips").select("id").eq("event_id", eventId).eq("org_id", orgId),
    ]);
    for (const answer of [grants, people, checklists, trips]) if (answer.error) throw answer.error;

    const tripIds = (trips.data ?? []).map((t) => t.id as string);
    const drivers = tripIds.length
      ? await supabase.from("greek_trip_drivers").select("member_id").in("trip_id", tripIds)
      : { data: [] as { member_id: string | null }[], error: null };
    if (drivers.error) throw drivers.error;

    const monitorIds = new Set(
      (checklists.data ?? []).flatMap((c) => {
        const meta = (c.metadata ?? {}) as { monitorIds?: unknown; sober_monitor_ids?: unknown };
        return [...idsFrom(meta.monitorIds), ...idsFrom(meta.sober_monitor_ids)];
      }),
    );
    const driverIds = new Set((drivers.data ?? []).map((d) => d.member_id).filter(Boolean) as string[]);
    const now = Date.now();

    return NextResponse.json({
      permissions: PERMISSIONS,
      grants: (grants.data ?? [])
        .filter((g) => new Date(String(g.expires_at)).getTime() > now)
        .map((g) => ({ userId: g.user_id, permission: g.permission, expiresAt: g.expires_at })),
      people: (people.data ?? []).map((p) => ({
        userId: p.user_id as string,
        name: (p.preferred_name as string | null)?.trim() || (p.full_name as string | null) || "Member",
        soberMonitor: monitorIds.has(p.id as string) || monitorIds.has(p.user_id as string),
        driver: driverIds.has(p.id as string),
      })),
    });
  },
);

export const POST = orgRoute(
  {
    params: z.object({ id: uuid }),
    body: z.object({
      userId: uuid,
      permission: z.enum(PERMISSIONS),
      granted: z.boolean(),
    }),
    roles: NAMERS,
    resolveOrgId,
  },
  async ({ supabase, params, body }) => {
    // The database checks again: only the owner or President, never for
    // themselves, and the access is logged in the chapter's activity.
    const { error } = await supabase.rpc("set_event_access", {
      p_event_id: params.id,
      p_user_id: body.userId,
      p_permission: body.permission,
      p_granted: body.granted,
    });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  },
);
