import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createServiceClient } from "@/lib/supabase/server";

export const hiddenAnswer = () =>
  NextResponse.json({ error: "Your seat can't open these records yet. Ask a chapter officer for help." }, { status: 403 });

/**
 * Some tables still go by a person's role, so someone let in by a seat can pass
 * the route's check and then see an empty table. An empty answer would read as
 * "there is nothing here". This tells the two apart: it answers with a refusal
 * when the chapter has rows this person can't see, and null otherwise.
 */
export async function refuseIfHidden(
  supabase: SupabaseClient,
  table: string,
  orgId: string,
): Promise<NextResponse | null> {
  const first = (client: SupabaseClient) => client.from(table).select("id").eq("org_id", orgId).limit(1);
  const seen = await first(supabase);
  if (seen.error) return dbError(seen.error, { where: `hidden.${table}` });
  if (seen.data?.length) return null;
  const all = await first((await createServiceClient()) as SupabaseClient);
  if (all.error) return dbError(all.error, { where: `hidden.${table}` });
  if (!all.data?.length) return null;
  return hiddenAnswer();
}
