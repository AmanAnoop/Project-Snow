export function getUniversityAdminEmails(): string[] {
  const raw = process.env.UNIVERSITY_ADMIN_EMAILS ?? "";
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function getUniversityAdminCampuses(): string[] {
  const raw = process.env.UNIVERSITY_ADMIN_CAMPUSES ?? "";
  return raw
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
}

export function isUniversityAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const admins = getUniversityAdminEmails();
  if (admins.length === 0) return false;
  return admins.includes(email.toLowerCase());
}

type AdminCandidate = { email?: string | null; email_confirmed_at?: string | null } | null | undefined;

/** Allowlisted and the address is confirmed. Use this for access decisions. */
export function isUniversityAdminUser(user: AdminCandidate): boolean {
  return Boolean(user?.email && user.email_confirmed_at && isUniversityAdminEmail(user.email));
}

/**
 * Which organizations a university admin may see. With no campus list
 * configured they see none (it used to mean "all"), and an organization with
 * no campus is never in scope.
 */
export function isCampusInScope(campus: string | null | undefined, campuses = getUniversityAdminCampuses()): boolean {
  const c = String(campus ?? "").trim();
  return Boolean(c) && campuses.includes(c);
}
