import { formatInZone } from "@/lib/datetime";

/** How a recruit agreed to texts, as an officer records it. */
export const CONSENT_SOURCES = [
  { value: "in_person", label: "In person", words: "in person" },
  { value: "paper_form", label: "On a paper form", words: "on a paper form" },
  { value: "message", label: "In a message", words: "in a message" },
  { value: "phone_call", label: "On a call", words: "on a call" },
  { value: "manual_entry", label: "Told an officer", words: "told an officer" },
] as const;

/** Only the public form records this one. */
const FROM_INTEREST_FORM = "interest_form";

export function isOfficerConsentSource(value: unknown): value is string {
  return CONSENT_SOURCES.some((s) => s.value === value);
}

export interface TextConsent {
  phone: string | null;
  communication_consent: boolean | null;
  consent_timestamp: string | null;
  consent_source?: string | null;
  consent_recorded_by_name?: string | null;
  opted_out: boolean | null;
}

/** The same rule the database applies before every text (may_text_recruit, migration 335). */
export function textConsentOf(lead: TextConsent): "yes" | "no" | "stopped" | "no_phone" {
  if (!lead.phone?.trim()) return "no_phone";
  if (lead.opted_out) return "stopped";
  return lead.communication_consent && lead.consent_timestamp && lead.consent_source ? "yes" : "no";
}

/** The record in words: when, how, and who wrote it down. */
export function textConsentLine(lead: TextConsent, timeZone: string): string {
  const state = textConsentOf(lead);
  if (state === "no_phone") return "No phone number";
  if (state === "stopped") return "Asked for no more texts";
  if (state === "no") return "Hasn't agreed to texts";
  const how = lead.consent_source === FROM_INTEREST_FORM ? "on the interest form" : CONSENT_SOURCES.find((s) => s.value === lead.consent_source)?.words;
  const line = [`Agreed to texts ${formatInZone(lead.consent_timestamp!, "date", timeZone)}`, how].filter(Boolean).join(", ");
  return lead.consent_recorded_by_name ? `${line}. Recorded by ${lead.consent_recorded_by_name}` : line;
}
