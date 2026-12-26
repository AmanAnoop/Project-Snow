import type { SupabaseClient } from "@supabase/supabase-js";
import { awardCheckInPoints } from "@/lib/attendance-points";

export type DoorKind = "member" | "rsvp" | "pnm";

export interface DoorResult {
  result: "checked_in" | "already";
  kind: "rsvp" | "pnm";
  id: string;
  memberId: string | null;
  name: string | null;
  checkedInAt: string | null;
  pointsAwarded: number;
}

/**
 * Checks one person in through the database step from migration 150, which
 * locks that person's row: when several phones scan at once, exactly one gets
 * "checked_in" and the rest get "already" with the first time. Points are
 * awarded only on "checked_in", so they are awarded once. Errors are thrown
 * for the route's error boundary to turn into a plain sentence.
 */
export async function doorCheckIn(
  supabase: SupabaseClient,
  input: {
    orgId: string;
    eventId: string;
    eventType: string;
    kind: DoorKind;
    target: string;
    method: "manual" | "qr" | "rotating_ticket";
    actorId: string | null;
    /**
     * Client used to record the points once the database has accepted the
     * check-in. Routes pass the server's own client so a one-night door
     * helper's check-ins still earn the member their points.
     */
    pointsClient?: SupabaseClient;
  },
): Promise<DoorResult> {
  const { data, error } = await supabase.rpc("event_door_check_in", {
    p_event_id: input.eventId,
    p_kind: input.kind,
    p_target: input.target,
    p_method: input.method,
  });
  if (error) throw error;
  const row = (data ?? {}) as Record<string, unknown>;
  if (row.result !== "checked_in" && row.result !== "already") {
    throw new Error("Check-in returned no result");
  }

  const memberId = typeof row.member_id === "string" ? row.member_id : null;
  let pointsAwarded = 0;
  if (row.result === "checked_in" && memberId) {
    const points = await awardCheckInPoints({
      supabase: input.pointsClient ?? supabase,
      orgId: input.orgId,
      memberId,
      eventId: input.eventId,
      eventType: input.eventType,
      createdBy: input.actorId ?? undefined,
    });
    if (points.awarded) pointsAwarded = points.points;
    else if (points.reason && points.reason !== "already_awarded" && points.reason !== "no_rule") {
      // The check-in itself is saved; a points failure is logged, not hidden.
      console.error("[events] check-in points not awarded", points.reason);
    }
  }

  return {
    result: row.result,
    kind: row.kind === "pnm" ? "pnm" : "rsvp",
    id: String(row.id),
    memberId,
    name: typeof row.name === "string" ? row.name : null,
    checkedInAt: typeof row.checked_in_at === "string" ? row.checked_in_at : null,
    pointsAwarded,
  };
}
