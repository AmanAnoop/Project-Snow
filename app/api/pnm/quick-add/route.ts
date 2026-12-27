import { NextResponse } from "next/server";
import { getMemberRole } from "@/lib/api-org-role";
import { boardsEnabled } from "@/lib/board/access";
import { createClient, createServiceClient } from "@/lib/supabase/server";

/** Whether this chapter has the quick add sheet (`boards`). Adding itself goes through /api/pnm. */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });
  if (!(await getMemberRole(supabase, user.id, orgId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const org = await supabase.from("organizations").select("settings").eq("id", orgId).maybeSingle();
  if (org.error || !org.data) return NextResponse.json({ on: false });
  return NextResponse.json({ on: (await boardsEnabled(await createServiceClient(), org.data.settings)) === true });
}
