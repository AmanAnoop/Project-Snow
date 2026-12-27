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

/**
 * Event types the database accepts (the `event_type` enum, migration 001).
 * Anything else would fail on save, so the server refuses it first.
 */
export const EVENT_TYPES = [
  "chapter_meeting", "recruitment", "mixer", "formal", "date_party",
  "brotherhood", "sisterhood", "philanthropy", "service", "tailgate",
  "alumni_event", "new_member_education", "standards", "retreat",
  "practice", "game", "tournament", "tryout", "team_meeting", "fundraiser",
  "travel", "conditioning", "volunteer", "other",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export function isEventType(value: unknown): value is EventType {
  return typeof value === "string" && (EVENT_TYPES as readonly string[]).includes(value);
}

/** Parties, and anything we can't tell apart from one. Every entry is an EVENT_TYPES value. */
const ASKED = new Set<EventType>(["mixer", "date_party", "formal", "tailgate", "brotherhood", "sisterhood", "other"]);

export function asksSafety(eventType: string): boolean {
  return isEventType(eventType) && ASKED.has(eventType);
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

/**
 * Who was told that an event is waiting for approval. "you" and
 * "you_and_advisor": the person who made it is the one who approves it.
 */
export type ApprovalSentTo = "president" | "owner" | "you" | "you_and_advisor" | "nobody";

export function approvalText(sentTo: ApprovalSentTo): string {
  if (sentTo === "president") return "Sent to your president for approval";
  if (sentTo === "owner") return "Sent to your chapter's owner for approval";
  if (sentTo === "you") return "Waiting for your approval";
  if (sentTo === "you_and_advisor") return "Waiting for your approval, and sent to your advisor";
  return "Waiting for your president's approval";
}
