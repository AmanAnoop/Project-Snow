/**
 * Links that let a member join a chapter's roster.
 *
 * Not the same as the public recruitment page (`/join/<slug>`), which only
 * records an interested person as a recruitment lead.
 */

/** Upper-case letters and digits only; empty string when nothing usable. */
export function normalizeInviteCode(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
}

/** Path that opens onboarding on the join step with the code filled in. */
export function memberJoinPath(inviteCode: unknown): string {
  const code = normalizeInviteCode(inviteCode);
  return code ? `/onboarding?code=${code}` : "/onboarding";
}

export function memberJoinUrl(origin: string, inviteCode: unknown): string {
  return `${origin.replace(/\/+$/, "")}${memberJoinPath(inviteCode)}`;
}

/** Escape text placed inside an HTML email. */
export function escapeHtml(value: string): string {
  return String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );
}
