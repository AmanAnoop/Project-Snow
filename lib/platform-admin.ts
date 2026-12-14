export function getPlatformAdminEmails(): string[] {
  const raw = process.env.PLATFORM_ADMIN_EMAILS ?? "";
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isPlatformAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const admins = getPlatformAdminEmails();
  if (admins.length === 0) return false;
  return admins.includes(email.toLowerCase());
}

type AdminCandidate = { email?: string | null; email_confirmed_at?: string | null } | null | undefined;

/**
 * The allowlist is by email address, so it only counts when the account has
 * proven it owns that address. Use this, not isPlatformAdminEmail, for any
 * access decision.
 */
export function isPlatformAdminUser(user: AdminCandidate): boolean {
  return Boolean(user?.email && user.email_confirmed_at && isPlatformAdminEmail(user.email));
}
