/**
 * Turns a database (or any other) error into a sentence a person can act on.
 * Safe to use in the browser and on the server. It does not log: routes use
 * `dbError` in lib/api/errors.ts, which does both.
 *
 *   const { error } = await supabase.from("tasks").delete().eq("id", id);
 *   if (error) toast.error(plainError(error, "Couldn't delete the task. Try again.").message);
 */
export interface PlainError {
  message: string;
  status: number;
}

export const GENERIC_ERROR = "Something went wrong. Try again.";

const BY_CODE: Record<string, PlainError> = {
  "42501": { message: "You don't have permission to do this.", status: 403 },
  "23505": { message: "That already exists.", status: 409 },
  "23503": { message: "Something this depends on is missing or still in use. Refresh and try again.", status: 409 },
  "23514": { message: "Some of the information is not allowed. Check it and try again.", status: 400 },
  "23502": { message: "Some required information is missing.", status: 400 },
  "22P02": { message: "Some of the information is not valid. Check it and try again.", status: 400 },
  P0002: { message: "We couldn't find that.", status: 404 },
  PGRST116: { message: "We couldn't find that.", status: 404 },
};

/** Codes our own database rules raise with a sentence written for people. */
const RAISED: Record<string, number> = { P0001: 400, "42501": 403, "23514": 400, "23503": 409 };

/** Phrases from the database's own messages. Whole phrases, because our sentences also say "policy". */
const TECHNICAL = /\bviolates\b|row-level security|permission denied|duplicate key|null value in|invalid input|syntax error|\b(relation|table|column|constraint|schema|function) "/i;

/** Ours start with a capital letter; the database's own never do. */
function isSentenceForPeople(message: string): boolean {
  return /^[A-Z]/.test(message) && message.includes(" ") && !TECHNICAL.test(message);
}

export function plainError(error: unknown, fallback: string = GENERIC_ERROR): PlainError {
  const { code, message } = (error && typeof error === "object" ? error : {}) as { code?: unknown; message?: unknown };
  if (typeof code === "string") {
    if (code in RAISED && typeof message === "string" && isSentenceForPeople(message)) {
      return { message, status: RAISED[code] };
    }
    if (Object.hasOwn(BY_CODE, code)) return { ...BY_CODE[code] };
  }
  return { message: fallback, status: 500 };
}
