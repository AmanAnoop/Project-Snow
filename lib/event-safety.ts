/**
 * The three safety questions of the fast "New event" page. Their answers, not
 * a hand-picked level, decide the risk level through lib/risk-model.ts. The
 * server asks for them again, so no phone can leave one out.
 */
import { riskTier, type RiskTier } from "@/lib/risk-model";

export interface SafetyAnswers {
  alcohol: boolean | null;
  offCampus: boolean | null;
  /** About how many people. */
  people: number | null;
}

export const NO_ANSWERS: SafetyAnswers = { alcohol: null, offCampus: null, people: null };

/** Parties, and anything we can't tell apart from one. */
const ASKED = new Set(["mixer", "date_party", "formal", "tailgate", "brotherhood", "sisterhood", "social", "other"]);

export function asksSafety(eventType: string): boolean {
  return ASKED.has(eventType);
}

/** The first question still to answer, or null when nothing is missing. */
export function missingSafetyAnswer(eventType: string, a: SafetyAnswers): string | null {
  if (!asksSafety(eventType)) return null;
  if (typeof a.alcohol !== "boolean") return "Will there be alcohol?";
  if (typeof a.offCampus !== "boolean") return "Is it on or off campus?";
  if (typeof a.people !== "number" || !Number.isFinite(a.people) || a.people < 1) return "About how many people?";
  return null;
}

/** Works out the level. A question that wasn't asked counts as "no". */
export function safetyTier(eventType: string, a: SafetyAnswers): RiskTier {
  return riskTier({
    eventType,
    alcohol: a.alcohol === true,
    offCampus: a.offCampus === true,
    expectedAttendance: a.people ?? 0,
  });
}

/** Who was told that an event is waiting for approval. */
export type ApprovalSentTo = "president" | "owner" | "you" | "nobody";

export function approvalText(sentTo: ApprovalSentTo): string {
  if (sentTo === "president") return "Sent to your president for approval";
  if (sentTo === "owner") return "Sent to your chapter's owner for approval";
  if (sentTo === "you") return "Waiting for your approval";
  return "Waiting for your president's approval";
}
