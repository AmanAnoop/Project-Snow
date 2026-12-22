import { NextResponse } from "next/server";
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
  return NextResponse.json({ error: message }, { status });
}
