import { describe, expect, it } from "vitest";
import { recruitmentNumbers, stageOf, stageRank, isRecruitmentLead, PNM_STAGES } from "@/lib/recruitment";
import {
  countBallots,
  parseThreshold,
  tallyBidVote,
  thresholdLabel,
  DEFAULT_THRESHOLD,
} from "@/lib/recruitment-vote";

describe("stageOf", () => {
  it("uses the stage column when present", () => {
    expect(stageOf({ stage: "bid_voted", status: "bid_discussion" })).toBe("bid_voted");
  });

  it("falls back to the old status before the migration", () => {
    expect(stageOf({ status: "contacted" })).toBe("met");
    expect(stageOf({ status: "high_priority" })).toBe("invited");
    expect(stageOf({ status: "removed" })).toBe("dropped");
    expect(stageOf({ status: "accepted" })).toBe("accepted");
    expect(stageOf({ status: "nonsense" })).toBe("lead");
    expect(stageOf({ stage: "nonsense", status: null })).toBe("lead");
  });

  it("orders stages with outcomes last", () => {
    expect(stageRank("lead")).toBeLessThan(stageRank("met"));
    expect(stageRank("met")).toBeLessThan(stageRank("invited"));
    expect(stageRank("bid_extended")).toBeLessThan(stageRank("accepted"));
    expect(stageRank("accepted")).toBe(stageRank("dropped"));
  });
});

describe("recruitmentNumbers", () => {
  it("is all zero with no PNMs and no acceptance rate", () => {
    const n = recruitmentNumbers([]);
    expect(n.leads).toBe(0);
    expect(n.met).toBe(0);
    expect(n.bidsOut).toBe(0);
    expect(n.acceptanceRate).toBeNull();
    for (const s of PNM_STAGES) expect(n.byStage[s]).toBe(0);
  });

  it("counts each stage and the funnel", () => {
    const stages = ["lead", "lead", "met", "invited", "bid_voted", "bid_extended", "accepted", "accepted", "accepted", "declined", "dropped"];
    const n = recruitmentNumbers(stages.map((stage) => ({ stage })));
    expect(n.leads).toBe(11);
    // met, invited, bid_voted, bid_extended, 3 accepted, declined
    expect(n.met).toBe(8);
    expect(n.bidsOut).toBe(5);
    expect(n.bidsPending).toBe(1);
    expect(n.accepted).toBe(3);
    expect(n.declined).toBe(1);
    expect(n.dropped).toBe(1);
    expect(n.acceptanceRate).toBe(60);
    expect(n.byStage.lead).toBe(2);
  });

  it("rounds the acceptance rate", () => {
    const n = recruitmentNumbers([{ stage: "accepted" }, { stage: "accepted" }, { stage: "declined" }]);
    expect(n.acceptanceRate).toBe(67);
  });
});

describe("isRecruitmentLead", () => {
  it("is the owner, president and recruitment chair only", () => {
    expect(isRecruitmentLead("owner")).toBe(true);
    expect(isRecruitmentLead("president")).toBe(true);
    expect(isRecruitmentLead("recruitment_chair")).toBe(true);
    expect(isRecruitmentLead("social_chair")).toBe(false);
    expect(isRecruitmentLead("general_member")).toBe(false);
    expect(isRecruitmentLead(null)).toBe(false);
  });
});

describe("bid vote tally", () => {
  it("counts ballots and ignores unknown choices", () => {
    expect(countBallots(["yes", "no", "yes", "abstain", "maybe"])).toEqual({ yes: 2, no: 1, abstain: 1 });
  });

  it("passes at exactly two-thirds by default", () => {
    const t = tallyBidVote({ yes: 2, no: 1, abstain: 0 });
    expect(t.passed).toBe(true);
    expect(t.cast).toBe(3);
    expect(t.yesPercent).toBe(67);
  });

  it("fails just under two-thirds", () => {
    expect(tallyBidVote({ yes: 5, no: 3, abstain: 0 }).passed).toBe(false);
    expect(tallyBidVote({ yes: 6, no: 3, abstain: 0 }).passed).toBe(true);
  });

  it("does not count abstentions as votes cast", () => {
    const t = tallyBidVote({ yes: 2, no: 1, abstain: 10 });
    expect(t.passed).toBe(true);
    expect(t.turnout).toBe(13);
    expect(t.cast).toBe(3);
  });

  it("fails when nobody voted yes or no", () => {
    const t = tallyBidVote({ yes: 0, no: 0, abstain: 4 });
    expect(t.passed).toBe(false);
    expect(t.yesPercent).toBeNull();
  });

  it("respects other thresholds", () => {
    const threeQuarters = { numerator: 3, denominator: 4 };
    expect(tallyBidVote({ yes: 3, no: 1, abstain: 0 }, threeQuarters).passed).toBe(true);
    expect(tallyBidVote({ yes: 2, no: 1, abstain: 0 }, threeQuarters).passed).toBe(false);
    const unanimous = { numerator: 1, denominator: 1 };
    expect(tallyBidVote({ yes: 9, no: 0, abstain: 2 }, unanimous).passed).toBe(true);
    expect(tallyBidVote({ yes: 9, no: 1, abstain: 0 }, unanimous).passed).toBe(false);
    const half = { numerator: 1, denominator: 2 };
    expect(tallyBidVote({ yes: 2, no: 2, abstain: 0 }, half).passed).toBe(true);
  });

  it("reports the yes votes needed", () => {
    expect(tallyBidVote({ yes: 0, no: 2, abstain: 0 }).yesNeeded).toBe(4);
    expect(tallyBidVote({ yes: 0, no: 0, abstain: 0 }).yesNeeded).toBe(1);
    expect(tallyBidVote({ yes: 0, no: 1, abstain: 0 }, { numerator: 1, denominator: 1 }).yesNeeded).toBe(Number.POSITIVE_INFINITY);
  });

  it("falls back to two-thirds for an invalid threshold", () => {
    const bad = { numerator: 5, denominator: 3 };
    expect(tallyBidVote({ yes: 2, no: 1, abstain: 0 }, bad).passed).toBe(true);
    expect(tallyBidVote({ yes: 1, no: 1, abstain: 0 }, bad).passed).toBe(false);
  });

  it("parses and labels thresholds", () => {
    expect(parseThreshold("2/3")).toEqual(DEFAULT_THRESHOLD);
    expect(parseThreshold("3/2")).toBeNull();
    expect(parseThreshold("0/3")).toBeNull();
    expect(parseThreshold("abc")).toBeNull();
    expect(thresholdLabel({ numerator: 2, denominator: 3 })).toBe("Two-thirds of votes cast");
    expect(thresholdLabel({ numerator: 3, denominator: 5 })).toBe("3/5 of votes cast");
  });
});
