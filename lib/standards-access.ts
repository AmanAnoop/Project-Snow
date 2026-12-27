import type { SupabaseClient } from "@supabase/supabase-js";

/** Roles that handle standards cases. The database policies say the same. */
export const STANDARDS_ROLES = ["owner", "president", "vice_president", "standards_chair", "advisor"] as const;

/** Said for a missing case and for one that names the person asking, so the answer is the same. */
export const CASE_UNAVAILABLE = "We couldn't open that case. If it names you, another officer handles it.";

export interface NamedPeople {
  respondent_id?: string | null;
  named_member_ids?: string[] | null;
}

export type StandardsCaseRow = NamedPeople & Record<string, unknown> & { id: string; panel_member_ids?: string[] | null };

/** The signed-in person's roster entries in this chapter. Throws when it can't tell. */
export async function ownMemberIds(supabase: SupabaseClient, orgId: string, userId: string): Promise<string[]> {
  const { data, error } = await supabase.from("member_profiles").select("id").eq("org_id", orgId).eq("user_id", userId);
  if (error) throw error;
  return (data ?? []).map((row) => String(row.id));
}

/** Does the case name any of these people, as the respondent or otherwise? */
export function namesAnyOf(people: NamedPeople, memberIds: string[]): boolean {
  return memberIds.some((id) => id === people.respondent_id || (people.named_member_ids ?? []).includes(id));
}

/** A case this officer may work on, or null when it is missing or names them. */
export async function caseForOfficer(
  supabase: SupabaseClient,
  orgId: string,
  caseId: string,
  userId: string,
): Promise<StandardsCaseRow | null> {
  const { data, error } = await supabase.from("standards_cases").select("*").eq("id", caseId).eq("org_id", orgId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as StandardsCaseRow;
  return namesAnyOf(row, await ownMemberIds(supabase, orgId, userId)) ? null : row;
}
