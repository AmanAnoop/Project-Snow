import type { SupabaseClient } from "@supabase/supabase-js";
import { getPointsEligibilityMin } from "@/lib/attendance-points";
import { assessTeamMember } from "@/lib/sports-eligibility";
import { fetchAllRows } from "@/lib/supabase/paging";

interface Player {
  id: string;
  full_name: string;
  membership_status: string;
  payment_status: string;
  attendance_rate: number;
  is_unavailable: boolean;
}

/** Everything eligibility is worked out from, for every current player. Throws rather than guess from half of it. */
export async function loadTeamEligibility(supabase: SupabaseClient, orgId: string) {
  const [players, waivers, points, pointsMin] = await Promise.all([
    fetchAllRows<Player>(() => supabase.from("member_profiles").select("id, full_name, membership_status, payment_status, attendance_rate, is_unavailable").eq("org_id", orgId).in("membership_status", ["active", "new_member"])),
    fetchAllRows<{ member_id: string; waiver_type: string }>(() => supabase.from("sports_waivers").select("id, member_id, waiver_type").eq("org_id", orgId).eq("status", "completed")),
    fetchAllRows<{ member_id: string; points: number; entry_type: string }>(() => supabase.from("member_point_entries").select("id, member_id, points, entry_type").eq("org_id", orgId)),
    getPointsEligibilityMin(supabase, orgId),
  ]);
  if (players.error || waivers.error || points.error) throw players.error ?? waivers.error ?? points.error;

  const signed = new Map<string, string[]>();
  for (const w of waivers.data) signed.set(w.member_id, [...(signed.get(w.member_id) ?? []), w.waiver_type]);
  const totals = new Map<string, number>();
  for (const p of points.data) totals.set(p.member_id, (totals.get(p.member_id) ?? 0) + (p.entry_type === "deduction" ? -1 : 1) * Number(p.points ?? 0));

  return {
    pointsMin,
    players: players.data.map((p) => {
      const member = { ...p, attendance_rate: Number(p.attendance_rate ?? 0), completedWaiverTypes: signed.get(p.id) ?? [], pointsTotal: totals.get(p.id) ?? 0 };
      return { ...member, ...assessTeamMember(member, pointsMin) };
    }),
  };
}
