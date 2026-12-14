import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { logActivity } from "@/lib/activity";

/**
 * Event debrief (officers only; RLS enforces it too). PUT saves it; when
 * `incident` is given, an incident report is filed for the event and linked.
 */

const Body = z.object({
  actualAttendance: z.number().int().min(0).max(100000).nullable().optional(),
  wentWell: z.string().max(4000).nullable().optional(),
  toImprove: z.string().max(4000).nullable().optional(),
  hadIncident: z.boolean().optional(),
  incident: z
    .object({
      description: z.string().trim().min(1).max(4000),
      severity: z.enum(["low", "medium", "high", "critical"]),
    })
    .optional(),
});

async function context(id: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) } as const;
  if (!z.string().uuid().safeParse(id).success) return { error: NextResponse.json({ error: "Event not found" }, { status: 404 }) } as const;
  const { data: event } = await supabase.from("events").select("id, org_id, title, starts_at").eq("id", id).maybeSingle();
  if (!event) return { error: NextResponse.json({ error: "Event not found" }, { status: 404 }) } as const;
  return { supabase, user, event } as const;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await context(id);
  if ("error" in ctx) return ctx.error;
  const { data } = await ctx.supabase.from("event_debriefs").select("*").eq("event_id", id).maybeSingle();
  return NextResponse.json({ debrief: data ?? null });
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await context(id);
  if ("error" in ctx) return ctx.error;
  const { supabase, user, event } = ctx;

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const body = parsed.data;

  let incidentId: string | null | undefined;
  if (body.incident) {
    const { data: inc, error: incErr } = await supabase
      .from("incident_reports")
      .insert({
        org_id: event.org_id,
        event_id: event.id,
        reported_by: user.id,
        incident_date: event.starts_at,
        description: body.incident.description,
        severity: body.incident.severity,
        status: "open",
      })
      .select("id")
      .single();
    if (incErr) return NextResponse.json({ error: `Couldn't file the incident: ${incErr.message}` }, { status: 500 });
    incidentId = String(inc.id);
  }

  const row: Record<string, unknown> = { org_id: event.org_id, event_id: event.id, submitted_by: user.id };
  if (body.actualAttendance !== undefined) row.actual_attendance = body.actualAttendance;
  if (body.wentWell !== undefined) row.went_well = body.wentWell?.trim() || null;
  if (body.toImprove !== undefined) row.to_improve = body.toImprove?.trim() || null;
  if (body.hadIncident !== undefined || incidentId) row.had_incident = Boolean(body.hadIncident || incidentId);
  if (incidentId) row.incident_report_id = incidentId;

  const { data, error } = await supabase
    .from("event_debriefs")
    .upsert(row, { onConflict: "event_id" })
    .select("*")
    .single();
  if (error) {
    const status = error.code === "42501" ? 403 : 500;
    return NextResponse.json({ error: status === 403 ? "Only officers can write the debrief" : error.message }, { status });
  }

  await logActivity(supabase, {
    orgId: event.org_id,
    actorId: user.id,
    entityType: "event",
    entityId: event.id,
    action: incidentId ? "debrief_incident" : "debrief_saved",
    summary: incidentId ? "saved the debrief and filed an incident report" : "saved the event debrief",
  });
  return NextResponse.json({ debrief: data });
}
