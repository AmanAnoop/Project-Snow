import { NextResponse } from "next/server";
import { z } from "zod";
import { dbError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { BALLOT_CHOICES } from "@/lib/recruitment-vote";

/**
 * Cast a ballot. Once per member per vote (unique in the database). The
 * policy checks the vote is open and the caller may vote in it. Nothing is
 * logged to the timeline: a ballot is private to the voter.
 */
export const POST = orgRoute(
  { body: z.object({ orgId: uuid, voteId: uuid, choice: z.enum(BALLOT_CHOICES) }) },
  async ({ supabase, user, orgId, body }) => {
    const { error } = await supabase.from("pnm_bid_ballots").insert({
      org_id: orgId,
      vote_id: body.voteId,
      voter_id: user.id,
      choice: body.choice,
    });
    if (error) {
      if (error.code === "23505") return jsonError("You have already voted on this PNM.", 409);
      if (error.code === "42501") return jsonError("This vote is closed, or you are not eligible to vote in it.", 403);
      return dbError(error, { where: "pnm.bid-votes.ballot", fallback: "Your vote wasn't saved. Try again." });
    }
    return NextResponse.json({ ok: true, choice: body.choice }, { status: 201 });
  },
);
