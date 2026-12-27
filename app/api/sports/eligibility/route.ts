import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { requireAnyPermission } from "@/lib/api-org-role";
import { createClient } from "@/lib/supabase/server";
import { loadTeamEligibility } from "@/lib/sports-eligibility-load";

/** Who is ready to play or travel, and why not. For the people who pick the team or run its trips. */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const denied = await requireAnyPermission(supabase, orgId, ["edit_roster", "manage_travel", "manage_payments"]);
  if (denied) return denied;

  try {
    const { players } = await loadTeamEligibility(supabase, orgId);
    return NextResponse.json({ players: players.map((p) => ({ id: p.id, name: p.full_name, eligible: p.eligible, issues: p.issues })) });
  } catch (error) {
    return dbError(error, { where: "sports.eligibility", fallback: "Couldn't work out eligibility. Try again." });
  }
}
