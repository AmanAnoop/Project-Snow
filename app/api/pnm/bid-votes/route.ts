import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { logActivity } from "@/lib/activity";
import { dbError } from "@/lib/api/errors";
import { requirePermission } from "@/lib/api-org-role";
import { stageOf, stageRank } from "@/lib/recruitment";
import { parseThreshold, tallyBidVote, type BallotCounts, type VoteTally } from "@/lib/recruitment-vote";

const PNM_ENTITY = "pnm" as const;

export interface BidVoteRow {
  id: string;
  pnm_id: string;
  pnm_name: string;
  eligibility: "members" | "officers";
  threshold_numerator: number;
  threshold_denominator: number;
  status: "open" | "closed" | "cancelled";
  outcome: "passed" | "failed" | null;
  yes_count: number | null;
  no_count: number | null;
  abstain_count: number | null;
  eligible_count: number | null;
  opened_at: string;
  closed_at: string | null;
}

export interface BidVoteView extends BidVoteRow {
  /** The caller's own ballot, if they voted. */
  myChoice: "yes" | "no" | "abstain" | null;
  /** Only for people who manage recruitment: live or final counts. */
  tally: (VoteTally & { eligible: number }) | null;
}

const COLUMNS =
  "id, pnm_id, pnm_name, eligibility, threshold_numerator, threshold_denominator, status, outcome, yes_count, no_count, abstain_count, eligible_count, opened_at, closed_at";

async function liveCounts(supabase: SupabaseClient, voteId: string): Promise<(BallotCounts & { eligible: number }) | null> {
  const { data, error } = await supabase.rpc("pnm_bid_vote_counts", { p_vote_id: voteId });
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row) return null;
  return {
    yes: Number(row.yes_votes ?? 0),
    no: Number(row.no_votes ?? 0),
    abstain: Number(row.abstain_votes ?? 0),
    eligible: Number(row.eligible_voters ?? 0),
  };
}

function thresholdOf(v: Pick<BidVoteRow, "threshold_numerator" | "threshold_denominator">) {
  return { numerator: v.threshold_numerator, denominator: v.threshold_denominator };
}

/**
 * Bid votes. Whoever manages recruitment, by role or seat, sees every vote with
 * counts. Everyone else sees the open votes they may vote in and
 * their own ballot only — never counts or anyone else's choice (RLS).
 */
export const GET = orgRoute(
  { query: z.object({ org_id: uuid }) },
  async ({ supabase, user, orgId }) => {
    const denied = await requirePermission(supabase, orgId, "manage_recruitment");
    // Couldn't check: say so, rather than show someone who runs the vote a member's view.
    if (denied && denied.status !== 403) return denied;
    const lead = !denied;
    const { data: votes, error } = await supabase
      .from("pnm_bid_votes")
      .select(COLUMNS)
      .eq("org_id", orgId)
      .order("opened_at", { ascending: false })
      .limit(200);
    if (error) {
      if (error.code === "42P01") return NextResponse.json({ votes: [], isLead: lead, unavailable: true });
      return dbError(error, { where: "pnm.bid-votes", fallback: "Couldn't load the votes. Try again." });
    }
    const rows = (votes ?? []) as BidVoteRow[];

    const ids = rows.map((v) => v.id);
    const mine = new Map<string, BidVoteView["myChoice"]>();
    if (ids.length > 0) {
      const { data: ballots } = await supabase
        .from("pnm_bid_ballots")
        .select("vote_id, choice")
        .eq("voter_id", user.id)
        .in("vote_id", ids);
      for (const b of ballots ?? []) mine.set(String(b.vote_id), b.choice as BidVoteView["myChoice"]);
    }

    const out: BidVoteView[] = [];
    for (const v of rows) {
      let tally: BidVoteView["tally"] = null;
      if (lead) {
        if (v.status === "open") {
          const counts = await liveCounts(supabase, v.id);
          if (counts) tally = { ...tallyBidVote(counts, thresholdOf(v)), eligible: counts.eligible };
        } else if (v.status === "closed") {
          tally = {
            ...tallyBidVote({ yes: v.yes_count ?? 0, no: v.no_count ?? 0, abstain: v.abstain_count ?? 0 }, thresholdOf(v)),
            eligible: v.eligible_count ?? 0,
          };
        }
      }
      out.push({ ...v, myChoice: mine.get(v.id) ?? null, tally });
    }
    return NextResponse.json({ votes: out, isLead: lead });
  },
);

/** Open a bid vote for a PNM. */
export const POST = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      pnmId: uuid,
      eligibility: z.enum(["members", "officers"]).default("members"),
      threshold: z.string().default("2/3"),
    }),
    permission: "manage_recruitment",
  },
  async ({ supabase, user, orgId, body }) => {
    const threshold = parseThreshold(body.threshold);
    if (!threshold) return jsonError("Choose a valid pass threshold", 400);

    const { data: lead } = await supabase
      .from("pnm_leads")
      .select("id, stage, status")
      .eq("id", body.pnmId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!lead) return jsonError("PNM not found", 404);
    const stage = stageOf(lead);
    if (stageRank(stage) >= stageRank("bid_extended")) {
      return jsonError("This PNM already has a bid or an outcome.", 409);
    }

    const { data, error } = await supabase
      .from("pnm_bid_votes")
      .insert({
        org_id: orgId,
        pnm_id: body.pnmId,
        eligibility: body.eligibility,
        threshold_numerator: threshold.numerator,
        threshold_denominator: threshold.denominator,
        opened_by: user.id,
      })
      .select(COLUMNS)
      .single();
    if (error) {
      if (error.code === "23505") return jsonError("A vote is already open for this PNM.", 409);
      if (error.code === "42P01") return jsonError("Bid votes need the latest database update (migration 086).", 503);
      return dbError(error, { where: "pnm.bid-votes", fallback: "Couldn't save that. Try again." });
    }

    await logActivity(supabase, {
      orgId,
      actorId: user.id,
      entityType: PNM_ENTITY,
      entityId: body.pnmId,
      action: "bid_vote_opened",
      summary: body.eligibility === "officers" ? "opened a bid vote (officers)" : "opened a bid vote",
    });
    return NextResponse.json(data, { status: 201 });
  },
);

/**
 * Close a vote (count it and, if it passed, move the PNM to "Bid voted") or
 * cancel it (no result).
 */
export const PATCH = orgRoute(
  {
    body: z.object({ orgId: uuid, voteId: uuid, action: z.enum(["close", "cancel"]) }),
    permission: "manage_recruitment",
  },
  async ({ supabase, user, orgId, body }) => {
    const { data: vote } = await supabase
      .from("pnm_bid_votes")
      .select(COLUMNS)
      .eq("id", body.voteId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!vote) return jsonError("Vote not found", 404);
    const v = vote as BidVoteRow;
    if (v.status !== "open") return jsonError("This vote is already closed.", 409);

    if (body.action === "cancel") {
      const { error } = await supabase
        .from("pnm_bid_votes")
        .update({ status: "cancelled", closed_by: user.id })
        .eq("id", v.id)
        .eq("status", "open");
      if (error) return dbError(error, { where: "pnm.bid-votes", fallback: "Couldn't save that. Try again." });
      await logActivity(supabase, {
        orgId, actorId: user.id, entityType: PNM_ENTITY, entityId: v.pnm_id,
        action: "bid_vote_cancelled", summary: "cancelled a bid vote",
      });
      return NextResponse.json({ ok: true, status: "cancelled" });
    }

    // Close in one update guarded on status = 'open'. The database counts again
    // as it closes (migration 357), and what it recorded is what is reported.
    const counts = await liveCounts(supabase, v.id);
    if (!counts) return jsonError("Could not count the ballots", 500);
    const tally = tallyBidVote(counts, thresholdOf(v));
    const outcome = tally.passed ? "passed" : "failed";

    const { data: closed, error } = await supabase
      .from("pnm_bid_votes")
      .update({
        status: "closed",
        outcome,
        yes_count: tally.yes,
        no_count: tally.no,
        abstain_count: tally.abstain,
        eligible_count: counts.eligible,
        closed_by: user.id,
      })
      .eq("id", v.id)
      .eq("status", "open")
      .select("id, outcome, yes_count, no_count, abstain_count, eligible_count")
      .maybeSingle();
    if (error) return dbError(error, { where: "pnm.bid-votes", fallback: "Couldn't save that. Try again." });
    if (!closed) return jsonError("This vote is already closed.", 409);

    const recorded = closed as unknown as Pick<BidVoteRow, "outcome" | "yes_count" | "no_count" | "abstain_count">;
    const result = tallyBidVote(
      { yes: recorded.yes_count ?? tally.yes, no: recorded.no_count ?? tally.no, abstain: recorded.abstain_count ?? tally.abstain },
      thresholdOf(v),
    );
    const passed = (recorded.outcome ?? outcome) === "passed";

    // Results stay with the people who manage recruitment: the timeline says closed, not how.
    await logActivity(supabase, {
      orgId, actorId: user.id, entityType: PNM_ENTITY, entityId: v.pnm_id,
      action: "bid_vote_closed", summary: "closed a bid vote",
    });

    let moved = false;
    if (passed) {
      const { data: lead } = await supabase
        .from("pnm_leads")
        .select("id, stage, status")
        .eq("id", v.pnm_id)
        .eq("org_id", orgId)
        .maybeSingle();
      if (lead) {
        const from = stageOf(lead);
        if (stageRank(from) < stageRank("bid_voted")) {
          const { error: moveErr } = await supabase
            .from("pnm_leads")
            .update({ stage: "bid_voted" })
            .eq("id", v.pnm_id)
            .eq("org_id", orgId);
          if (!moveErr) {
            moved = true;
            await logActivity(supabase, {
              orgId, actorId: user.id, entityType: PNM_ENTITY, entityId: v.pnm_id,
              action: "stage_changed", summary: "moved to Bid voted",
              metadata: { to: "bid_voted" },
            });
          }
        }
      }
    }

    return NextResponse.json({ ok: true, status: "closed", outcome: passed ? "passed" : "failed", tally: result, moved });
  },
);
