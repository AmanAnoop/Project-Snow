/** The email an applicant gets. One place, so what officers are shown is what is sent. */
export const APPLICANT_DECISIONS: Record<string, string> = {
  accepted: "Your application was accepted.",
  declined: "Your application was not accepted.",
  waitlisted: "You're on the waiting list.",
};

/** The key in organizations.settings; on only when it is exactly true (migration 343). */
export const APPLICANT_EMAIL_SETTING = "email_applicants";

export const applicantEmailsOn = (settings: unknown): boolean =>
  (settings as Record<string, unknown> | null | undefined)?.[APPLICANT_EMAIL_SETTING] === true;

export function applicantEmail(club: string, status: string) {
  return { subject: `Your application to ${club}`, text: `${club}: ${APPLICANT_DECISIONS[status]}` };
}
