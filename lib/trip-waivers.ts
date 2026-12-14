/**
 * Trip waivers: a trip can require one form (`greek_travel_trips.waiver_form_id`).
 * A member who is going can only be confirmed once they have signed it.
 * The database enforces the same rule (migration 088).
 *
 * Pure.
 */

export interface WaiverRsvp {
  member_id: string;
  status: string;
  confirmed_at?: string | null;
}

/** Why this RSVP can't be confirmed, or null if it can. */
export function confirmProblem(input: {
  status: string;
  waiverFormId: string | null | undefined;
  signed: boolean;
}): string | null {
  if (input.status !== "attending") return "Only members who are going can be confirmed.";
  if (input.waiverFormId && !input.signed) return "This member hasn't signed the trip waiver yet.";
  return null;
}

export interface WaiverSummary {
  required: boolean;
  going: number;
  signed: number;
  /** Going but not signed. */
  missing: string[];
  confirmed: number;
}

export function waiverSummary(input: {
  waiverFormId: string | null | undefined;
  rsvps: WaiverRsvp[];
  signedMemberIds: Iterable<string>;
}): WaiverSummary {
  const signed = new Set(input.signedMemberIds);
  const going = input.rsvps.filter((r) => r.status === "attending");
  const required = Boolean(input.waiverFormId);
  return {
    required,
    going: going.length,
    signed: required ? going.filter((r) => signed.has(r.member_id)).length : going.length,
    missing: required ? going.filter((r) => !signed.has(r.member_id)).map((r) => r.member_id) : [],
    confirmed: going.filter((r) => r.confirmed_at).length,
  };
}
