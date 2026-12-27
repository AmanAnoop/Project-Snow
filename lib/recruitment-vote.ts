/**
 * Bid votes: counting ballots and deciding whether a vote passed.
 *
 * Rule: a vote passes when yes ÷ (yes + no) is at least the threshold.
 * Abstentions are recorded and shown, but they are not "votes cast", so they
 * neither help nor hurt. A vote where nobody voted yes or no fails.
 * A tie is exactly half, so it passes only where half is enough.
 * The database counts at the moment of closing: a ballot is either in the count
 * or refused, and one from someone no longer eligible by then is left out.
 * Fractions are compared exactly (yes × denominator ≥ numerator × cast).
 */

export const BALLOT_CHOICES = ["yes", "no", "abstain"] as const;
export type BallotChoice = (typeof BALLOT_CHOICES)[number];

export type VoteEligibility = "members" | "officers";

export interface Threshold {
  numerator: number;
  denominator: number;
}

export const DEFAULT_THRESHOLD: Threshold = { numerator: 2, denominator: 3 };

export const THRESHOLD_OPTIONS: Array<{ value: string; label: string; threshold: Threshold }> = [
  { value: "2/3", label: "Two-thirds of votes cast", threshold: { numerator: 2, denominator: 3 } },
  { value: "3/4", label: "Three-quarters of votes cast", threshold: { numerator: 3, denominator: 4 } },
  { value: "4/5", label: "Four-fifths of votes cast", threshold: { numerator: 4, denominator: 5 } },
  { value: "1/2", label: "Half of votes cast or more", threshold: { numerator: 1, denominator: 2 } },
  { value: "1/1", label: "Unanimous", threshold: { numerator: 1, denominator: 1 } },
];

export function isBallotChoice(value: unknown): value is BallotChoice {
  return typeof value === "string" && (BALLOT_CHOICES as readonly string[]).includes(value);
}

export function isValidThreshold(t: Threshold): boolean {
  return (
    Number.isInteger(t.numerator) &&
    Number.isInteger(t.denominator) &&
    t.numerator > 0 &&
    t.denominator > 0 &&
    t.numerator <= t.denominator
  );
}

export interface BallotCounts {
  yes: number;
  no: number;
  abstain: number;
}

export function countBallots(choices: ReadonlyArray<string>): BallotCounts {
  const counts: BallotCounts = { yes: 0, no: 0, abstain: 0 };
  for (const c of choices) if (isBallotChoice(c)) counts[c] += 1;
  return counts;
}

export interface VoteTally extends BallotCounts {
  /** yes + no. */
  cast: number;
  /** Everyone who voted, abstentions included. */
  turnout: number;
  /** yes ÷ cast as a whole percent; null when nobody voted yes or no. */
  yesPercent: number | null;
  /** Fewest yes votes needed to pass with the current no votes. */
  yesNeeded: number;
  passed: boolean;
}

export function tallyBidVote(counts: BallotCounts, threshold: Threshold = DEFAULT_THRESHOLD): VoteTally {
  const t = isValidThreshold(threshold) ? threshold : DEFAULT_THRESHOLD;
  const yes = Math.max(0, Math.floor(counts.yes));
  const no = Math.max(0, Math.floor(counts.no));
  const abstain = Math.max(0, Math.floor(counts.abstain));
  const cast = yes + no;
  const passed = cast > 0 && yes * t.denominator >= t.numerator * cast;
  // Smallest y with y × d ≥ n × (y + no)  ⇔  y × (d − n) ≥ n × no.
  let yesNeeded: number;
  if (t.numerator === t.denominator) yesNeeded = no > 0 ? Number.POSITIVE_INFINITY : 1;
  else yesNeeded = Math.max(1, Math.ceil((t.numerator * no) / (t.denominator - t.numerator)));
  return {
    yes,
    no,
    abstain,
    cast,
    turnout: cast + abstain,
    yesPercent: cast > 0 ? Math.round((yes / cast) * 100) : null,
    yesNeeded,
    passed,
  };
}

export function thresholdLabel(t: Threshold): string {
  const match = THRESHOLD_OPTIONS.find(
    (o) => o.threshold.numerator === t.numerator && o.threshold.denominator === t.denominator,
  );
  return match ? match.label : `${t.numerator}/${t.denominator} of votes cast`;
}

export function parseThreshold(value: string | null | undefined): Threshold | null {
  const m = /^(\d+)\/(\d+)$/.exec(String(value ?? "").trim());
  if (!m) return null;
  const t = { numerator: Number(m[1]), denominator: Number(m[2]) };
  return isValidThreshold(t) ? t : null;
}
