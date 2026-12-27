import { after, NextResponse } from "next/server";
import { plainError } from "@/lib/api/plain-error";

/**
 * Writes an error to the server log. Row values (`details`) are left out:
 * they can hold names, emails and phone numbers.
 */
export function logError(where: string, error: unknown): void {
  if (error instanceof Error) {
    console.error(`[api] ${where}`, error);
    return;
  }
  const e = (error && typeof error === "object" ? error : { message: String(error) }) as Record<string, unknown>;
  console.error(`[api] ${where}`, { code: e.code, message: e.message, hint: e.hint });
}

/** Once the person has their answer, so nobody waits for it. */
function tellStaff(where: string, error: unknown): void {
  try {
    after(async () => (await import("@/lib/observability/server-errors")).reportServerError(where, error));
  } catch {
    // Not inside a request, such as in a test. The log above has it.
  }
}

/**
 * The one way a route answers when the database refuses or fails: the detail
 * goes to the log and the person gets a plain sentence.
 *
 *   const { data, error } = await supabase.from("payments").select("id");
 *   if (error) return dbError(error, { where: "payments.list", fallback: "Couldn't load dues. Try again." });
 *
 * Inside `orgRoute`, `userRoute` and `publicRoute`, `if (error) throw error;`
 * does the same with the general sentence.
 */
export function dbError(error: unknown, options: { where: string; fallback?: string }): NextResponse {
  logError(options.where, error);
  const { message, status } = plainError(error, options.fallback);
  // A refusal or a missing field is the person's to fix. Anything else is ours, so staff hear about it.
  if (status >= 500) tellStaff(options.where, error);
  return NextResponse.json({ error: message }, { status });
}
