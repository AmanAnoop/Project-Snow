import { NextResponse } from "next/server";
import { hiddenAnswer, refuseIfHidden } from "@/lib/api/hidden-rows";
import { dbError } from "@/lib/api/errors";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { requireAnyPermission } from "@/lib/api-org-role";

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const denied = await requireAnyPermission(supabase, orgId, ["view_recruitment", "manage_recruitment"]);
  if (denied) return denied;
  const hidden = await refuseIfHidden(supabase, "pnm_leads", orgId);
  if (hidden) return hidden;

  const { data: leads } = await supabase.from("pnm_leads").select("id").eq("org_id", orgId);
  const pnmIds = (leads ?? []).map((l) => l.id);
  if (pnmIds.length === 0) return NextResponse.json([]);

  const service = await createServiceClient();
  const [{ data, error, count }, all] = await Promise.all([
    supabase
      .from("pnm_evaluations")
      .select("*", { count: "exact" })
      .in("pnm_id", pnmIds)
      .order("created_at", { ascending: false }),
    service.from("pnm_evaluations").select("id", { count: "exact", head: true }).in("pnm_id", pnmIds),
  ]);

  if (error || all.error) return dbError(error ?? all.error, { where: "pnm.evaluations.GET" });
  // A few evaluations would read as the chapter's average, so it is all of them or none.
  if ((count ?? 0) < (all.count ?? 0)) return hiddenAnswer();
  return NextResponse.json(data ?? []);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { orgId, pnmId, scores, comments, anonymous } = body as {
    orgId: string;
    pnmId: string;
    scores: Record<string, number>;
    comments?: string;
    anonymous?: boolean;
  };

  if (!orgId || !pnmId) {
    return NextResponse.json({ error: "orgId and pnmId required" }, { status: 400 });
  }

  const denied = await requireAnyPermission(supabase, orgId, ["manage_recruitment", "view_recruitment"]);
  if (denied) return denied;

  const { data: lead } = await supabase
    .from("pnm_leads")
    .select("id")
    .eq("id", pnmId)
    .eq("org_id", orgId)
    .maybeSingle();

  if (!lead) return NextResponse.json({ error: "PNM not found" }, { status: 404 });

  let evaluatorName = "Anonymous";
  if (!anonymous) {
    const { data: prof } = await supabase.from("profiles").select("full_name").eq("id", user.id).single();
    evaluatorName = String(prof?.full_name ?? "Member");
  }

  const { data, error } = await supabase
    .from("pnm_evaluations")
    .insert({
      pnm_id: pnmId,
      evaluator_id: anonymous ? null : user.id,
      evaluator_name: evaluatorName,
      character: scores.character ?? 3,
      involvement: scores.involvement ?? 3,
      leadership_potential: scores.leadership_potential ?? 3,
      academic_seriousness: scores.academic_seriousness ?? 3,
      mutual_interest: scores.mutual_interest ?? 3,
      social_fit: scores.social_fit ?? 3,
      risk_concern: scores.risk_concern ?? 1,
      comments: comments || null,
      is_anonymous: Boolean(anonymous),
    })
    .select()
    .single();

  if (error) return dbError(error, { where: "pnm.evaluations.POST" });
  return NextResponse.json(data, { status: 201 });
}
