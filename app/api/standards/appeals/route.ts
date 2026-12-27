import { NextResponse } from "next/server";
import { z } from "zod";
import { logError } from "@/lib/api/errors";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { createNotification } from "@/lib/notifications";
import { createServiceClient } from "@/lib/supabase/server";

const words = z.string().trim().min(1).max(5000);

/**
 * Without `case_id`: decisions about me, with my appeals and their answers, and
 * nothing else from the case. With it: a case's appeal, for officers who can
 * read the case. The database decides both (migration 337).
 */
export const GET = orgRoute({ query: z.object({ org_id: uuid, case_id: uuid.optional() }) }, async ({ supabase, orgId, query }) => {
  if (!query.case_id) {
    const { data, error } = await supabase.rpc("my_standards_appeals", { p_org_id: orgId });
    if (error) throw error;
    return NextResponse.json({ mine: data ?? [] });
  }
  const [appeal, tookPart] = await Promise.all([
    supabase.from("standards_appeals").select("id, body, filed_at, answer_by, decision, answer, decided_at, reviewer_name").eq("org_id", orgId).eq("case_id", query.case_id).maybeSingle(),
    supabase.rpc("took_part_in_standards_decision", { p_case_id: query.case_id }),
  ]);
  if (appeal.error) throw appeal.error;
  if (tookPart.error) throw tookPart.error;
  return NextResponse.json({ appeal: appeal.data ?? null, canReview: tookPart.data === false });
});

/** Files an appeal: the member it is about, or an officer for them. */
export const POST = orgRoute({ body: z.object({ orgId: uuid, caseId: uuid, body: words }) }, async ({ supabase, body }) => {
  const { data, error } = await supabase.rpc("file_standards_appeal", { p_case_id: body.caseId, p_body: body.body });
  if (error) throw error;
  return NextResponse.json({ id: data }, { status: 201 });
});

/** Answers an appeal. The database refuses anyone who took part in the decision. */
export const PATCH = orgRoute(
  { permission: "manage_standards", body: z.object({ orgId: uuid, appealId: uuid, decision: z.enum(["upheld", "changed", "overturned"]), answer: words }) },
  async ({ supabase, orgId, body }) => {
    const { data, error } = await supabase.rpc("answer_standards_appeal", { p_appeal_id: body.appealId, p_decision: body.decision, p_answer: body.answer });
    if (error) throw error;
    // The answer is saved. A problem with the notification doesn't undo it.
    try {
      const service = await createServiceClient();
      const { data: member } = await service.from("member_profiles").select("user_id").eq("id", (data as { member_id: string }).member_id).maybeSingle();
      if (member?.user_id) {
        await createNotification(service, { userId: String(member.user_id), orgId, type: "standards", title: "Your appeal was answered", body: "Open My obligations to read it.", link: "/standards/mine" });
      }
    } catch (err) {
      logError("standards.appeals.notify", err);
    }
    return NextResponse.json(data);
  },
);
