/**
 * Officer positions ("Treasurer", "Risk Chair", "House Manager").
 *
 * Two kinds:
 *  - role-backed: the key is an officer role. Its holders follow
 *    `org_members.role` (migration 085 trigger), so they are changed on the
 *    Members tab, not here.
 *  - custom: created by an admin on the Positions screen; holders are
 *    assigned and ended by hand.
 *
 * Pure (no Supabase), so it is shared by API routes, pages and tests.
 */

import { ROLE_LABELS, type RoleName } from "@/lib/permissions";

/** Who can create custom seats and edit their permissions. */
export const POSITION_EDITOR_ROLES: readonly RoleName[] = ["owner", "president"];

/** Who can assign at least some seats. Advisors are limited to ordinary seats. */
export const POSITION_ADMIN_ROLES: readonly RoleName[] = ["owner", "president", "advisor"];

/** Roles that are not a seat on the board (mirrors `is_officer_role` in 085). */
export const NON_OFFICER_ROLES: readonly RoleName[] = ["general_member", "alumni", "parent", "player"];

/** Same list as `is_role_position_key` in migration 085. */
export const ROLE_POSITION_KEYS: readonly string[] = [
  "owner", "president", "vice_president", "treasurer", "secretary",
  "social_chair", "recruitment_chair", "risk_manager", "philanthropy_chair",
  "alumni_chair", "nme_chair", "standards_chair", "pr_chair", "advisor",
  "university_admin", "captain", "co_captain", "coach", "travel_coordinator",
  "equipment_manager", "safety_officer", "tryout_coordinator", "campus_rec_admin",
];

export function isRolePositionKey(key: string | null | undefined): boolean {
  return Boolean(key) && ROLE_POSITION_KEYS.includes(String(key));
}

const KEY_RE = /^[a-z0-9_]{1,48}$/;

export function isValidPositionKey(key: string): boolean {
  return KEY_RE.test(key);
}

/** "House Manager" → "house_manager" (fits the org_positions.key check). */
export function positionKeyFromTitle(title: string): string {
  const base = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40)
    .replace(/_+$/g, "");
  return base || "position";
}

/**
 * A key for a new custom position that collides with neither an existing
 * position nor a role (so a custom "Treasurer" never shadows the role seat).
 */
export function uniquePositionKey(title: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = positionKeyFromTitle(title);
  const free = (k: string) => !used.has(k) && !isRolePositionKey(k)
    && k !== "internal_vice_president" && k !== "external_vice_president";
  if (free(base)) return base;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${base}_${i}`;
    if (free(candidate)) return candidate;
  }
  return `${base}_${Date.now().toString(36)}`.slice(0, 48);
}

/** Title for a position key when no row is loaded (role label, else humanized key). */
export function positionTitleForKey(key: string, titles?: Map<string, string> | Record<string, string>): string {
  const fromMap = titles instanceof Map ? titles.get(key) : titles?.[key];
  if (fromMap) return fromMap;
  if (key === "owner") return "Owner";
  if (key === "pr_chair") return "PR Chair";
  const label = (ROLE_LABELS as Record<string, string>)[key];
  if (label) return label;
  return key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface PositionHolderRow {
  user_id: string | null;
  starts_on: string | null;
  ends_on: string | null;
}

/** Holds the seat on `today`: started (or no start) and not yet ended (`ends_on` is exclusive). */
export function isCurrentHolder(h: PositionHolderRow, today: string): boolean {
  if (h.starts_on && h.starts_on.slice(0, 10) > today) return false;
  if (h.ends_on && h.ends_on.slice(0, 10) <= today) return false;
  return true;
}

/** "Jane Doe · Risk Chair", "Risk Chair (vacant)", or just the name. */
export function assigneeWithPosition(
  assigneeName: string | null | undefined,
  positionTitle: string | null | undefined,
): string | null {
  const name = assigneeName?.trim() || null;
  const pos = positionTitle?.trim() || null;
  if (name && pos) return `${name} · ${pos}`;
  if (pos) return `${pos} (vacant)`;
  return name;
}
