import type { Permission } from "@/lib/permissions";

/**
 * Who has to sign a form, who has, and whether it is overdue.
 *
 *  - An event form (`forms.event_id`) is for the members going to that event.
 *  - Otherwise a chapter-wide required form (`forms.is_required`) is for every
 *    active member and new member.
 *  - Any other form has no audience: nobody "still needs" to sign it.
 *
 * Due dates are date-only (`forms.due_date`) and are compared with today's
 * date in the chapter's time zone.
 *
 * Pure: no database.
 */

import { isPastDateKey } from "@/lib/datetime";

/** Any one of these, from a role or a seat, manages forms: who has signed, reminders and exports. */
export const FORM_MANAGERS = ["manage_forms", "manage_org_settings", "manage_documents"] as const satisfies readonly [Permission, ...Permission[]];

export type FormAudience = "event" | "chapter" | "none";

export interface SignerForm {
  id: string;
  is_required?: boolean | null;
  event_id?: string | null;
  due_date?: string | null;
}

export interface SignerMember {
  id: string;
  full_name: string;
  user_id?: string | null;
  membership_status?: string | null;
}

export interface SignerResponse {
  member_id: string | null;
  submitted_at?: string | null;
}

export interface SignerEntry {
  memberId: string;
  name: string;
  userId: string | null;
  submittedAt: string | null;
}

export const CHAPTER_FORM_STATUSES = ["active", "new_member"] as const;

export function formAudience(form: SignerForm): FormAudience {
  if (form.event_id) return "event";
  if (form.is_required) return "chapter";
  return "none";
}

/**
 * Split the audience into signed / not signed. Members who signed but are not
 * in the audience (a guest, someone who stopped going) still count as signed.
 */
export function formSigners(input: {
  form: SignerForm;
  members: SignerMember[];
  responses: SignerResponse[];
  /** For event forms: member ids with an RSVP of "going". */
  goingMemberIds?: string[];
}): { audience: FormAudience; signed: SignerEntry[]; notSigned: SignerEntry[] } {
  const audience = formAudience(input.form);
  const byId = new Map(input.members.map((m) => [m.id, m]));
  const submitted = new Map<string, string | null>();
  for (const r of input.responses) {
    if (!r.member_id) continue;
    const prev = submitted.get(r.member_id);
    const at = r.submitted_at ?? null;
    if (prev === undefined || (at && (!prev || at < prev))) submitted.set(r.member_id, at);
  }

  let audienceIds: string[] = [];
  if (audience === "event") {
    audienceIds = [...new Set(input.goingMemberIds ?? [])].filter((id) => byId.has(id));
  } else if (audience === "chapter") {
    audienceIds = input.members
      .filter((m) => !m.membership_status || (CHAPTER_FORM_STATUSES as readonly string[]).includes(m.membership_status))
      .map((m) => m.id);
  }

  const entry = (id: string): SignerEntry => {
    const m = byId.get(id);
    return { memberId: id, name: m?.full_name ?? "Member", userId: m?.user_id ?? null, submittedAt: submitted.get(id) ?? null };
  };

  const signedIds = new Set(submitted.keys());
  const signed = [...signedIds].filter((id) => byId.has(id)).map(entry);
  const notSigned = audienceIds.filter((id) => !signedIds.has(id)).map(entry);
  const byName = (a: SignerEntry, b: SignerEntry) => a.name.localeCompare(b.name);
  return { audience, signed: signed.sort(byName), notSigned: notSigned.sort(byName) };
}

/** What sending reminders came to, for the officer who pressed the button. `owing` counts everyone who still has a form to fill in. */
export function reminderOutcome(n: { owing: number; reminded: number; noAccount: number }): { failed: number; message: string } {
  const people = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;
  const failed = n.owing - n.reminded - n.noAccount;
  if (n.owing === 0) return { failed, message: "Everyone has filled in their forms." };
  const waiting = [
    failed ? `${people(failed)} couldn't be reminded. Try again.` : "",
    n.noAccount ? `${people(n.noAccount)} still ${n.noAccount === 1 ? "owes" : "owe"} a form but ${n.noAccount === 1 ? "has" : "have"} no account yet.` : "",
  ].filter(Boolean);
  return { failed, message: [n.reminded ? `Reminded ${people(n.reminded)}.` : failed ? "No reminders were sent." : "", ...waiting].filter(Boolean).join(" ") };
}

/** The due date has passed in the chapter's zone (the whole day is over). */
export function isFormOverdue(
  form: { due_date?: string | null },
  timeZone: string,
  now: Date = new Date(),
): boolean {
  return isPastDateKey(form.due_date ?? null, timeZone, now);
}

/** Header + rows for a responses CSV (cells are made safe by lib/csv.ts). */
export function responsesCsvRows(input: {
  fields: Array<{ id: string; label: string; type?: string }>;
  responses: Array<{
    responses: Record<string, unknown> | null;
    signature?: string | null;
    submitted_at?: string | null;
    member_name?: string | null;
    member_email?: string | null;
  }>;
}): unknown[][] {
  const fields = input.fields.filter((f) => f.type !== "signature");
  const header = ["Member", "Email", "Submitted at", ...fields.map((f) => f.label || f.id), "Signed"];
  const rows = input.responses.map((r) => {
    const answers = r.responses ?? {};
    return [
      r.member_name ?? "",
      r.member_email ?? "",
      r.submitted_at ?? "",
      ...fields.map((f) => {
        const v = answers[f.id] ?? answers[f.label];
        if (typeof v === "boolean") return v ? "yes" : "no";
        return v == null ? "" : v;
      }),
      r.signature || input.fields.some((f) => f.type === "signature" && answers[f.id]) ? "yes" : "no",
    ];
  });
  return [header, ...rows];
}
