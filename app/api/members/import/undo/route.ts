import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Undo a roster import from the last 7 days (undo_roster_import, migration 212). */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to undo an import." }, { status: 401 });

  const body = await request.json().catch(() => null) as { batchId?: string } | null;
  if (!body?.batchId) return NextResponse.json({ error: "Choose an import to undo." }, { status: 400 });

  const { data, error } = await supabase.rpc("undo_roster_import", { p_batch_id: body.batchId });
  if (error) {
    const message = error.message.includes("already undone")
      ? "This import was already undone."
      : error.message.includes("7 days")
        ? "Imports can only be undone for 7 days."
        : error.code === "42501"
          ? "Only officers who manage the roster can undo an import."
          : "Could not undo the import. Nothing was changed. Try again.";
    if (!["42501", "22023"].includes(String(error.code))) console.error("[roster import undo] failed", error.message);
    // Already undone, or past 7 days: asking again can never work, so say so (gone).
    const gone = error.message.includes("already undone") || error.message.includes("7 days");
    return NextResponse.json({ error: message, ...(gone ? { gone: true } : {}) }, { status: error.code === "42501" ? 403 : gone ? 409 : 400 });
  }

  return NextResponse.json(data);
}
