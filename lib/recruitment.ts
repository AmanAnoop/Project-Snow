/**
 * Recruitment pipeline: one stage per PNM, and the chapter's recruitment numbers.
 *
 * `pnm_leads.stage` (migration 086) is the source of truth. The older
 * `pnm_leads.status` column is kept in step by a database trigger, so pages that
 * still read `status` (dashboard, health score) keep working.
 */

export const PNM_STAGES = [
  "lead",
  "met",
  "invited",
  "bid_voted",
  "bid_extended",
  "accepted",
  "declined",
  "dropped",
] as const;

export type PnmStage = (typeof PNM_STAGES)[number];

/** Stages a PNM moves through in order; the last three are outcomes. */
export const OPEN_STAGES: readonly PnmStage[] = ["lead", "met", "invited", "bid_voted", "bid_extended"];
export const CLOSED_STAGES: readonly PnmStage[] = ["accepted", "declined", "dropped"];

export const STAGE_LABEL: Record<PnmStage, string> = {
  lead: "Lead",
  met: "Met",
  invited: "Invited",
  bid_voted: "Bid voted",
  bid_extended: "Bid extended",
  accepted: "Accepted",
  declined: "Declined",
  dropped: "Dropped",
};

export const STAGE_COLOR: Record<PnmStage, "gray" | "blue" | "purple" | "orange" | "green" | "red"> = {
  lead: "gray",
  met: "blue",
  invited: "blue",
  bid_voted: "purple",
  bid_extended: "orange",
  accepted: "green",
  declined: "red",
  dropped: "gray",
};

export function isPnmStage(value: unknown): value is PnmStage {
  return typeof value === "string" && (PNM_STAGES as readonly string[]).includes(value);
}

/** Old `status` values → stage. Same mapping as the backfill in migration 086. */
const LEGACY_STATUS_TO_STAGE: Record<string, PnmStage> = {
  lead: "lead",
  contacted: "met",
  attended: "met",
  interested: "met",
  invited: "invited",
  high_priority: "invited",
  bid_discussion: "invited",
  bid_extended: "bid_extended",
  accepted: "accepted",
  declined: "declined",
  removed: "dropped",
};

/** The stage of a lead row, falling back to its old status before migration 086 is applied. */
export function stageOf(lead: { stage?: string | null; status?: string | null }): PnmStage {
  if (isPnmStage(lead.stage)) return lead.stage;
  return LEGACY_STATUS_TO_STAGE[String(lead.status ?? "lead")] ?? "lead";
}

/** Position in the pipeline (outcomes share the last position). */
export function stageRank(stage: PnmStage): number {
  const open = OPEN_STAGES.indexOf(stage);
  return open >= 0 ? open : OPEN_STAGES.length;
}

/** Stages that mean someone in the chapter has met the PNM. */
const MET_OR_LATER: readonly PnmStage[] = ["met", "invited", "bid_voted", "bid_extended", "accepted", "declined"];
/** Stages that mean a bid was extended (answered or not). */
const BID_EXTENDED_OR_ANSWERED: readonly PnmStage[] = ["bid_extended", "accepted", "declined"];

export interface RecruitmentNumbers {
  /** Every PNM on the list, dropped ones included. */
  leads: number;
  /** PNMs someone has met (met or any later stage, not dropped). */
  met: number;
  /** Bids extended in total (still waiting, accepted or declined). */
  bidsOut: number;
  /** Bids still waiting for an answer. */
  bidsPending: number;
  accepted: number;
  declined: number;
  dropped: number;
  /** Accepted ÷ bids extended, as a whole percent; null when no bid is out. */
  acceptanceRate: number | null;
  byStage: Record<PnmStage, number>;
}

export function recruitmentNumbers(leads: ReadonlyArray<{ stage?: string | null; status?: string | null }>): RecruitmentNumbers {
  const byStage = Object.fromEntries(PNM_STAGES.map((s) => [s, 0])) as Record<PnmStage, number>;
  for (const lead of leads) byStage[stageOf(lead)] += 1;
  const sum = (stages: readonly PnmStage[]) => stages.reduce((n, s) => n + byStage[s], 0);
  const bidsOut = sum(BID_EXTENDED_OR_ANSWERED);
  return {
    leads: leads.length,
    met: sum(MET_OR_LATER),
    bidsOut,
    bidsPending: byStage.bid_extended,
    accepted: byStage.accepted,
    declined: byStage.declined,
    dropped: byStage.dropped,
    acceptanceRate: bidsOut > 0 ? Math.round((byStage.accepted / bidsOut) * 100) : null,
    byStage,
  };
}

/** Roles that run recruitment: open and close bid votes, see results and evaluations. */
export const RECRUITMENT_LEAD_ROLES = ["owner", "president", "recruitment_chair"] as const;

export function isRecruitmentLead(role: string | null | undefined): boolean {
  return (RECRUITMENT_LEAD_ROLES as readonly string[]).includes(String(role ?? ""));
}
