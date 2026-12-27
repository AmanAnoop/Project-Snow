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

const SIGNATURE_IMAGE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
/** The bytes each kind of picture starts with. */
const STARTS_WITH: Record<string, (head: string) => boolean> = {
  png: (head) => head.startsWith("\x89PNG\r\n\x1a\n"),
  jpeg: (head) => head.startsWith("\xff\xd8\xff"),
  webp: (head) => head.startsWith("RIFF") && head.slice(8, 12) === "WEBP",
};
/** Shorter than any real picture of a signature, in base64 characters. */
const MIN_SIGNATURE = 80;

/** A picture the signature pad can make: PNG, JPEG or WebP, with something in it. */
export function isSignature(value: unknown): value is string {
  const found = typeof value === "string" ? SIGNATURE_IMAGE.exec(value) : null;
  if (!found || found[2].length < MIN_SIGNATURE || found[2].length % 4 !== 0) return false;
  return STARTS_WITH[found[1]](atob(found[2].slice(0, 16)));
}

/** The signature to keep with the answers: the first signed question that was on screen, whatever its id. */
export function signatureFrom(fields: PublicFormField[], checked: PublicAnswers): string | null {
  const signed = visibleFields(fields, checked).find((field) => field.type === "signature" && isSignature(checked[field.id]));
  return signed ? String(checked[signed.id]) : null;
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
