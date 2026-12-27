import type { MemberStatus } from "@/types";

/** Members who appear in assignee dropdowns, housing, standards, etc. */
const SELECTABLE_STATUSES: MemberStatus[] = ["active", "new_member"];

export function isActiveMember(
  member: { membership_status: string },
): boolean {
  return SELECTABLE_STATUSES.includes(member.membership_status as MemberStatus);
}

export function filterActiveMembers<T extends { membership_status: string }>(
  members: T[],
): T[] {
  return members.filter(isActiveMember);
}

export function isPendingInvite(
  member: { membership_status: string },
): boolean {
  return member.membership_status === "pending_invite";
}

/** Members who have joined or are otherwise on the active roster (not invite-only). */
export function isRosterMember(
  member: { membership_status: string },
): boolean {
  return member.membership_status !== "pending_invite";
}

export function filterRosterMembers<T extends { membership_status: string }>(
  members: T[],
): T[] {
  return members.filter(isRosterMember);
}

export function filterPendingInvites<T extends { membership_status: string }>(
  members: T[],
): T[] {
  return members.filter(isPendingInvite);
}

/**
 * Roster columns every signed-in member may read (migration 210). Phone,
 * birthday, emergency contacts and officer notes are not among them: read
 * those with the `member_private_details` or `my_member_profile` database
 * functions. Use this instead of `select("*")` on member_profiles from a
 * signed-in client, which now fails.
 */
export const MEMBER_PUBLIC_COLUMNS = [
  "id", "org_id", "user_id", "full_name", "preferred_name", "email", "class_year",
  "graduation_year", "major", "hometown", "profile_photo_url", "membership_status",
  "role", "committees", "social_links", "jersey_number", "position", "uniform_size",
  "is_unavailable", "payment_status", "attendance_rate", "forms_completed", "forms_required",
  "created_at", "updated_at", "bio", "pronouns", "interests", "avatar_url",
  "cover_photo_url", "linkedin_url", "instagram_url", "twitter_url",
  "profile_visibility", "sports_status",
].join(", ");

/** Columns only the member themselves and officers may read. */
export const MEMBER_PRIVATE_COLUMNS = [
  "phone", "birthday", "emergency_contact_name", "emergency_contact_phone",
  "emergency_contact_relation", "notes",
] as const;

/** "About" fields a member can hide with their profile visibility setting. */
const VISIBILITY_HIDDEN_FIELDS = [
  "email", "bio", "pronouns", "interests", "hometown", "major", "class_year",
  "graduation_year", "social_links", "linkedin_url", "instagram_url",
  "twitter_url", "cover_photo_url",
] as const;

/**
 * Enforces each member's profile visibility for the person viewing:
 * "officers_only" hides the about fields from other members, "private" hides
 * them from everyone but the member and officers. Name, photo, role and status
 * always show so the roster still works.
 */
export function applyProfileVisibility<T extends { user_id?: string | null; profile_visibility?: string | null }>(
  members: T[],
  viewer: { userId: string; isOfficer: boolean },
): T[] {
  return members.map((m) => {
    const visibility = m.profile_visibility ?? "org_members";
    if (visibility === "org_members" || viewer.isOfficer || m.user_id === viewer.userId) return m;
    const copy: Record<string, unknown> = { ...m };
    for (const field of VISIBILITY_HIDDEN_FIELDS) {
      if (field in copy) copy[field] = Array.isArray(copy[field]) ? [] : null;
    }
    copy.profile_hidden = true;
    return copy as T;
  });
}

export interface MemberPrivateDetails {
  member_id: string;
  phone: string | null;
  birthday: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  emergency_contact_relation: string | null;
  notes: string | null;
}

/** Adds the private details this viewer may see (their own row, or every row for officers). */
export function mergePrivateDetails<T extends { id: string }>(
  members: T[],
  details: MemberPrivateDetails[] | null | undefined,
): Array<T & Partial<Omit<MemberPrivateDetails, "member_id">>> {
  const byId = new Map((details ?? []).map((d) => [String(d.member_id), d]));
  return members.map((m) => {
    const d = byId.get(String(m.id));
    if (!d) return m;
    const { member_id: _ignored, ...rest } = d;
    void _ignored;
    return { ...m, ...rest };
  });
}
