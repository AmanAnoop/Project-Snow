import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { MAX_IMPORT_ROWS, normalizeImportRows, type ImportPlan } from "@/components/roster/roster-import-plan";

/**
 * Roster import. Send { orgId, rows, commit: false } to see what would change,
 * then { orgId, rows, commit: true } to save. Everyone is added as a general
 * member; the database step (import_roster, migration 212) skips people
 * already on the roster, repeats, rows without an email and removed members,
 * and saves everything in one step that can be undone.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to import members." }, { status: 401 });

  const body = await request.json().catch(() => null) as { orgId?: string; rows?: unknown; commit?: boolean } | null;
  const orgId = body?.orgId;
  if (!orgId || !Array.isArray(body?.rows) || body.rows.length === 0) {
    return NextResponse.json({ error: "The file has no rows to import." }, { status: 400 });
  }
  if (body.rows.length > MAX_IMPORT_ROWS) {
    return NextResponse.json({ error: `Import at most ${MAX_IMPORT_ROWS} rows at a time.` }, { status: 400 });
  }

  const rows = normalizeImportRows(body.rows as Array<Record<string, unknown>>);
  if (rows.length === 0) {
    return NextResponse.json({ error: "The file has no rows to import." }, { status: 400 });
  }

  const { data, error } = await supabase.rpc("import_roster", {
    p_org_id: orgId,
    p_rows: rows,
    p_commit: body.commit === true,
  });

  if (error) {
    if (error.code === "42501") {
      return NextResponse.json({ error: "Only officers who manage the roster can import members." }, { status: 403 });
    }
    console.error("[roster import] failed", error.message);
    return NextResponse.json({ error: "The import did not save. Nothing was changed. Try again." }, { status: 500 });
  }

  return NextResponse.json(data as ImportPlan);
}
