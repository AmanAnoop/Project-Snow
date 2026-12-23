import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";

const eventOrg = async ({ supabase, params }: { supabase: import("@supabase/supabase-js").SupabaseClient; params: { id: string } }) =>
  (await supabase.from("events").select("org_id").eq("id", params.id).maybeSingle()).data?.org_id;

/**
 * The short survey after an event. Everyone sees their own answer; officers
 * also get the results without names (migration 156).
 */
export const GET = orgRoute(
  { params: z.object({ id: uuid }), resolveOrgId: eventOrg },
  async ({ supabase, user, orgId, params }) => {
    const [mine, canAnswer, summary] = await Promise.all([
      supabase.from("event_survey_responses").select("rating, comment, updated_at").eq("event_id", params.id).eq("user_id", user.id).maybeSingle(),
      supabase.rpc("can_answer_event_survey", { p_event_id: params.id, p_org_id: orgId }),
      // Officers only; the database refuses everyone else.
      supabase.rpc("event_survey_summary", { p_event_id: params.id }),
    ]);
    if (mine.error) throw mine.error;
    return NextResponse.json({
      mine: mine.data ?? null,
      canAnswer: Boolean(canAnswer.data),
      summary: summary.error ? null : summary.data,
    });
  },
);

export const POST = orgRoute(
  {
    params: z.object({ id: uuid }),
    body: z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).optional() }),
    resolveOrgId: eventOrg,
  },
  async ({ supabase, user, orgId, params, body }) => {
    const { data, error } = await supabase
      .from("event_survey_responses")
      .upsert(
        {
          event_id: params.id,
          org_id: orgId,
          user_id: user.id,
          rating: body.rating,
          comment: body.comment ? body.comment : null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "event_id,user_id" },
      )
      .select("rating, comment, updated_at")
      .single();
    if (error) {
      // The row rule refuses people who didn't come or an event that hasn't started.
      if (error.code === "42501") {
        return NextResponse.json({ error: "The survey is for people who came, once the event has started." }, { status: 403 });
      }
      throw error;
    }
    return NextResponse.json({ mine: data });
  },
);
