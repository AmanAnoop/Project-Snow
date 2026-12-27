/** Tournament bracket generation, display helpers, and score advancement. */

export type BracketType = "single_elimination" | "double_elimination" | "round_robin";

export interface BracketMatch {
  id: string;
  team1: string;
  team2: string;
  score1: number | null;
  score2: number | null;
  winner: string | null;
  /** Lower bracket slot (double elimination only) */
  bracket?: "winners" | "losers" | "grand_final";
}

export interface BracketRound {
  name: string;
  matches: BracketMatch[];
  bracket?: "winners" | "losers" | "grand_final";
}

export interface BracketData {
  type: BracketType;
  teams: string[];
  rounds: BracketRound[];
}

export const BRACKET_TYPES: Array<{ value: BracketType; label: string; description: string }> = [
  { value: "single_elimination", label: "Single elimination", description: "Lose once and you're out" },
  { value: "double_elimination", label: "Double elimination", description: "Winners + losers bracket" },
  { value: "round_robin", label: "Round robin", description: "Every team plays every other team" },
];

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

function emptyMatch(id: string, bracket?: BracketMatch["bracket"]): BracketMatch {
  return { id, team1: "TBD", team2: "TBD", score1: null, score2: null, winner: null, bracket };
}

function roundName(matchCount: number, roundNum: number): string {
  if (matchCount === 1) return "Final";
  if (matchCount === 2) return "Semifinals";
  if (matchCount === 4) return "Quarterfinals";
  return `Round ${roundNum}`;
}

export function buildBracket(type: BracketType, teams: string[]): BracketRound[] {
  if (type === "round_robin") return buildRoundRobin(teams);
  return settleBracket(shape(type, firstRound(teams)), type);
}

/** First-round match numbers in the order byes are handed out, so they spread. */
function spread(count: number): number[] {
  let order = [0];
  for (let size = 2; size <= count; size *= 2) order = order.flatMap((i) => [i, size - 1 - i]);
  // Position in the seeding sheet becomes the match each seed sits in.
  return order.map((_, seed) => order.indexOf(seed));
}

/** Teams in the order given, with a bye beside as many as need one. */
function firstRound(teams: string[]): BracketMatch[] {
  const size = Math.max(2, nextPowerOfTwo(teams.length));
  const withBye = new Set(spread(size / 2).slice(0, size - teams.length));
  const queue = [...teams];
  return Array.from({ length: size / 2 }, (_, i) => {
    const team1 = queue.shift() ?? "BYE";
    const team2 = withBye.has(i) ? "BYE" : queue.shift() ?? "BYE";
    return { ...emptyMatch(`w-r1-${i}`, "winners"), team1, team2 };
  });
}

/** The empty rounds that follow from a first round. */
function shape(type: BracketType, first: BracketMatch[]): BracketRound[] {
  const rounds: BracketRound[] = [{ name: roundName(first.length, 1), matches: first, bracket: "winners" }];
  for (let count = first.length / 2, n = 2; count >= 1; count /= 2, n++) {
    rounds.push({
      name: roundName(count, n),
      matches: Array.from({ length: count }, (_, i) => emptyMatch(`w-r${n}-${i}`, "winners")),
      bracket: "winners",
    });
  }
  if (type !== "double_elimination") return rounds;

  // Losers rounds come in pairs: survivors play each other, then meet those
  // just beaten in the next winners round.
  const winnersRounds = rounds.length;
  const losersRounds = 2 * (winnersRounds - 1);
  for (let n = 1; n <= losersRounds; n++) {
    const count = first.length / 2 ** Math.ceil(n / 2);
    rounds.push({
      name: n === losersRounds ? "Losers final" : `Losers R${n}`,
      matches: Array.from({ length: count }, (_, i) => emptyMatch(`l-r${n}-${i}`, "losers")),
      bracket: "losers",
    });
  }
  rounds.push({
    name: "Grand final",
    // The second is played only if the team from the losers bracket wins the first.
    matches: [emptyMatch("gf-0", "grand_final"), emptyMatch("gf-1", "grand_final")],
    bracket: "grand_final",
  });
  return rounds;
}

const loserOf = (m: BracketMatch) => (!m.winner ? "TBD" : m.winner === m.team1 ? m.team2 : m.team1);
const winnerOf = (m: BracketMatch) => m.winner ?? "TBD";

/** Who belongs in each match, from the matches that feed it. */
function sides(rounds: BracketRound[], ri: number, i: number): [string, string] {
  const round = rounds[ri];
  const winners = rounds.filter((r) => (r.bracket ?? "winners") === "winners");
  const losers = rounds.filter((r) => r.bracket === "losers");
  if (round.bracket === "grand_final") {
    const [first] = round.matches;
    if (i === 1) return first.winner && first.winner === first.team2 ? [first.team1, first.team2] : ["TBD", "TBD"];
    const unbeaten = winners[winners.length - 1].matches[0];
    return [winnerOf(unbeaten), losers.length ? winnerOf(losers[losers.length - 1].matches[0]) : loserOf(unbeaten)];
  }
  if (round.bracket === "losers") {
    const n = losers.indexOf(round) + 1;
    if (n === 1) return [loserOf(winners[0].matches[2 * i]), loserOf(winners[0].matches[2 * i + 1])];
    const before = losers[n - 2].matches;
    if (n % 2 === 1) return [winnerOf(before[2 * i]), winnerOf(before[2 * i + 1])];
    const dropping = winners[n / 2].matches;
    // Every other time from the far end, so a rematch comes as late as it can.
    return [winnerOf(before[i]), loserOf(dropping[(n / 2) % 2 === 1 ? dropping.length - 1 - i : i])];
  }
  const before = winners[winners.indexOf(round) - 1].matches;
  return [winnerOf(before[2 * i]), winnerOf(before[2 * i + 1])];
}

/**
 * Fills every match from the results so far: byes go through by themselves,
 * and a result whose teams have changed is cleared. Safe on saved brackets.
 */
export function settleBracket(saved: BracketRound[], type: BracketType): BracketRound[] {
  if (type === "round_robin" || !saved.length) return saved;
  const played = new Map(saved.flatMap((r) => r.matches).map((m) => [m.id, m]));
  const first = saved[0].matches.map((m) => ({ ...emptyMatch(m.id, "winners"), team1: m.team1, team2: m.team2 }));
  const rounds = shape(type, first);
  const settled = (match: BracketMatch, team1: string, team2: string): BracketMatch => {
    const next = { ...match, team1, team2 };
    if (team1 === "BYE" || team2 === "BYE") {
      const other = team1 === "BYE" ? team2 : team1;
      return { ...next, winner: other === "TBD" ? null : other };
    }
    const old = played.get(match.id);
    if (old?.winner && old.team1 === team1 && old.team2 === team2) {
      return { ...next, score1: old.score1, score2: old.score2, winner: old.winner };
    }
    return next;
  };
  // One at a time: a later match may depend on the one just filled.
  rounds.forEach((round, ri) => {
    round.matches.forEach((match, i) => {
      const [team1, team2] = ri === 0 ? [match.team1, match.team2] : sides(rounds, ri, i);
      round.matches[i] = settled(match, team1, team2);
    });
  });
  return rounds;
}

/** The winner of the whole bracket, once there is one. */
export function champion(rounds: BracketRound[], type: BracketType): string | null {
  if (type === "round_robin" || !rounds.length) return null;
  const last = rounds[rounds.length - 1].matches;
  if (type === "double_elimination" && last.length === 2) {
    const [first, again] = last;
    return first.winner && first.winner === first.team1 ? first.winner : again.winner;
  }
  return last[0].winner;
}

function buildRoundRobin(teams: string[]): BracketRound[] {
  const matches: BracketMatch[] = [];
  let idx = 0;
  for (let i = 0; i < teams.length; i++) {
    for (let j = i + 1; j < teams.length; j++) {
      matches.push({
        id: `rr-${idx++}`,
        team1: teams[i],
        team2: teams[j],
        score1: null,
        score2: null,
        winner: null,
      });
    }
  }
  return [{ name: "Round robin", matches }];
}

export function matchPlayable(match: BracketMatch): boolean {
  return (
    match.team1 !== "TBD" &&
    match.team2 !== "TBD" &&
    match.team1 !== "BYE" &&
    match.team2 !== "BYE" &&
    !match.winner
  );
}

export function resolveWinner(match: BracketMatch, score1: number, score2: number): string | null {
  if (score1 === score2) return null;
  return score1 > score2 ? match.team1 : match.team2;
}

/** Records a result and moves teams on. A tie, or a team not in the match, records nothing. */
export function advanceWinner(
  rounds: BracketRound[],
  roundIdx: number,
  matchId: string,
  winner: string,
  score1: number,
  score2: number,
  bracketType: BracketType,
): BracketRound[] {
  const current = settleBracket(rounds, bracketType);
  const match = current[roundIdx]?.matches.find((m) => m.id === matchId);
  if (!match || score1 === score2 || (winner !== match.team1 && winner !== match.team2)
    || [match.team1, match.team2].some((t) => t === "TBD" || t === "BYE")) return current;

  const scored = current.map((r, i) => (i === roundIdx
    ? { ...r, matches: r.matches.map((m) => (m.id === matchId ? { ...m, score1, score2, winner } : m)) }
    : r));
  return settleBracket(scored, bracketType);
}

/** CSS grid row span for bracket tree alignment (single/double elim). */
export function matchGridRow(roundIdx: number, matchIdx: number): { row: number; rowSpan: number } {
  const rowSpan = Math.pow(2, roundIdx);
  const row = matchIdx * rowSpan * 2 + 1;
  return { row, rowSpan };
}

export function paddedTeamCount(teams: number): number {
  return nextPowerOfTwo(teams);
}
