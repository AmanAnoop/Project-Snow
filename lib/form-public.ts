import { isPastDateKey } from "@/lib/datetime";
import { isFieldVisible } from "@/lib/form-conditions";

/**
 * Rules for a form answered through its shared link, used by the server and by
 * the page so both say the same thing.
 */
export interface PublicFormField {
  id: string;
  label: string;
  type: string;
  required?: boolean;
  options?: string[];
  placeholder?: string;
  showWhen?: { fieldId: string; equals: string | boolean };
}

export type PublicAnswers = Record<string, string | boolean>;

/** Everything sent at once, signatures included. */
export const MAX_SUBMISSION_BYTES = 2_000_000;
export const MAX_NAME = 120;
export const MAX_EMAIL = 254;
const MAX_SHORT_ANSWER = 1_000;
const MAX_LONG_ANSWER = 10_000;
/** A signature drawn on a phone is well under this. */
export const MAX_SIGNATURE = 500_000;

/** The due date is the last day a shared link takes answers, in the chapter's time zone. No due date, no end. */
export function isPublicFormClosed(dueDate: string | null | undefined, timeZone?: string | null, now?: Date): boolean {
  return isPastDateKey(dueDate, timeZone ?? undefined, now);
}

export function isSignature(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("data:image/");
}

function isAnswered(field: PublicFormField, value: unknown): boolean {
  if (field.type === "checkbox") return value === true;
  if (field.type === "signature") return isSignature(value);
  return typeof value === "string" && value.trim() !== "";
}

/** The questions on screen for these answers. */
export function visibleFields<T extends PublicFormField>(fields: T[], answers: PublicAnswers): T[] {
  return fields.filter((field) => isFieldVisible(field, answers));
}

export function missingRequired<T extends PublicFormField>(fields: T[], answers: PublicAnswers): T[] {
  return visibleFields(fields, answers).filter((field) => field.required && !isAnswered(field, answers[field.id]));
}

/**
 * The answers to save, or a sentence saying what to fix. Only questions on the
 * form that were on screen are kept.
 */
export function checkPublicAnswers(
  fields: PublicFormField[],
  raw: PublicAnswers,
): { ok: true; answers: PublicAnswers } | { ok: false; error: string } {
  const missing = missingRequired(fields, raw);
  if (missing.length > 0) {
    return { ok: false, error: `Complete required fields: ${missing.map((f) => f.label).join(", ")}` };
  }

  const answers: PublicAnswers = {};
  for (const field of visibleFields(fields, raw)) {
    const value = Object.hasOwn(raw, field.id) ? raw[field.id] : undefined;
    if (value === undefined || value === "") continue;
    if (field.type === "signature") {
      if (!isSignature(value)) return { ok: false, error: `Sign again: ${field.label}` };
      if (value.length > MAX_SIGNATURE) return { ok: false, error: `That signature is too large. Clear it and sign again: ${field.label}` };
    } else if (typeof value === "string") {
      const max = field.type === "textarea" ? MAX_LONG_ANSWER : MAX_SHORT_ANSWER;
      if (value.length > max) {
        return { ok: false, error: `Shorten your answer to ${max.toLocaleString("en-US")} characters or fewer: ${field.label}` };
      }
    }
    answers[field.id] = value;
  }
  return { ok: true, answers };
}

/** The request's text, or null once it passes `maxBytes`. Stops reading there. */
export async function readTextUpTo(request: Request, maxBytes: number): Promise<string | null> {
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}
