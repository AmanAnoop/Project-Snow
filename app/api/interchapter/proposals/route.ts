import { NextResponse } from "next/server";
import { moduleOff } from "@/app/api/interchapter/module-off";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/api-org-role";
import { PROPOSAL_ANSWERS, proposalAnswers } from "@/lib/interchapter-answers";

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });
  const off = await moduleOff([orgId], "interchapter");
  if (off) return off;

  const { data, error } = await supabase
    .from("interchapter_proposals")
    .select("*")
    .or(`proposing_org_id.eq.${orgId},target_org_id.eq.${orgId}`)
    .order("created_at", { ascending: false });

  if (error) return dbError(error, { where: "interchapter.proposals.GET" });
  return NextResponse.json(data ?? []);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { orgId, targetOrgId, eventName, eventType, estimatedAttendance, themeIdeas, venueIdeas, budgetEstimate, costSplitProposal, alcohol, riskLevel, philanthropyBeneficiary, proposedDates } = body;

  if (!orgId || !targetOrgId || !eventName) {
    return NextResponse.json({ error: "orgId, targetOrgId, and eventName required" }, { status: 400 });
  }
  const off = await moduleOff([orgId], "interchapter");
  if (off) return off;

  const denied = await requirePermission(supabase, orgId, "manage_events");
  if (denied) return denied;

  const { data, error } = await supabase
    .from("interchapter_proposals")
    .insert({
      proposing_org_id: orgId,
      target_org_id: targetOrgId,
      event_name: eventName,
      event_type: eventType ?? "mixer",
      estimated_attendance: estimatedAttendance != null ? parseInt(String(estimatedAttendance), 10) : null,
      theme_ideas: themeIdeas || null,
      venue_ideas: venueIdeas || null,
      budget_estimate: budgetEstimate != null ? parseFloat(String(budgetEstimate)) : null,
      cost_split_proposal: costSplitProposal || null,
      alcohol: Boolean(alcohol),
      risk_level: riskLevel ?? "low",
      philanthropy_beneficiary: philanthropyBeneficiary || null,
      proposed_dates: proposedDates ?? [],
      status: "pending",
    })
    .select()
    .single();

  if (error) return dbError(error, { where: "interchapter.proposals.POST" });
  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, orgId, status, responseMessage } = await request.json();
  if (!id || !orgId || !status) {
    return NextResponse.json({ error: "id, orgId, and status required" }, { status: 400 });
  }
  if (!(PROPOSAL_ANSWERS as readonly string[]).includes(status)) {
    return NextResponse.json({ error: "That isn't an answer to a proposal." }, { status: 400 });
  }
  const off = await moduleOff([orgId], "interchapter");
  if (off) return off;

  const denied = await requirePermission(supabase, orgId, "manage_events");
  if (denied) return denied;

  const { data: proposal, error: readError } = await supabase
    .from("interchapter_proposals")
    .select("target_org_id, proposing_org_id, status")
    .eq("id", id)
    .maybeSingle();

  if (readError) return dbError(readError, { where: "interchapter.proposals.read" });
  if (!proposal) return NextResponse.json({ error: "We couldn't find that proposal." }, { status: 404 });
  if (!(proposalAnswers(proposal, orgId) as string[]).includes(status)) {
    const theirs = proposal.target_org_id === orgId || proposal.proposing_org_id === orgId;
    return NextResponse.json({
      error: theirs && ["declined", "cancelled"].includes(proposal.status)
        ? "This proposal is closed."
        : "The other chapter has to give that answer.",
    }, { status: 403 });
  }

  const { data, error } = await supabase
    .from("interchapter_proposals")
    .update({
      status,
      response_message: responseMessage ?? null,
    })
    .eq("id", id)
    .select()
    .maybeSingle();

  if (error) return dbError(error, { where: "interchapter.proposals.PATCH" });
  if (!data) return NextResponse.json({ error: "You don't have permission to answer this proposal." }, { status: 403 });
  return NextResponse.json(data);
}
