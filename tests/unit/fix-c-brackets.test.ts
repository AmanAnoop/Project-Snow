import { describe, expect, it } from "vitest";
import { advanceWinner, buildBracket, champion, matchPlayable, type BracketRound, type BracketType } from "@/lib/tournament-bracket";

const names = (n: number) => Array.from({ length: n }, (_, i) => `Team ${i + 1}`);
const playable = (rounds: BracketRound[]) =>
  rounds.flatMap((r, ri) => r.matches.filter(matchPlayable).map((m) => ({ ri, m })));

/** Plays every match that can be played; `pick` says whether the first team wins. */
function playOut(type: BracketType, n: number, pick: (game: number) => boolean) {
  let rounds = buildBracket(type, names(n));
  const losses = new Map<string, number>(names(n).map((t) => [t, 0]));
  for (let game = 0; playable(rounds).length; game++) {
    if (game > 100) throw new Error("never ends");
    const { ri, m } = playable(rounds)[0];
    const first = pick(game);
    const loser = first ? m.team2 : m.team1;
    losses.set(loser, losses.get(loser)! + 1);
    rounds = advanceWinner(rounds, ri, m.id, first ? m.team1 : m.team2, first ? 1 : 0, first ? 0 : 1, type);
  }
  return { rounds, losses, winner: champion(rounds, type) };
}

const picks: Array<[string, (game: number) => boolean]> = [
  ["the first team wins", () => true],
  ["the second team wins", () => false],
  ["results alternate", (g) => g % 2 === 0],
  ["results come in threes", (g) => g % 3 === 0],
];

describe.each([2, 3, 4, 5, 6, 7, 8, 16])("%i teams", (n) => {
  it.each(picks)("single elimination finishes when %s", (_why, pick) => {
    const { losses, winner } = playOut("single_elimination", n, pick);
    expect(winner).toBeTruthy();
    for (const [team, lost] of losses) expect(lost, team).toBe(team === winner ? 0 : 1);
  });

  it.each(picks)("double elimination finishes when %s", (_why, pick) => {
    const { losses, winner } = playOut("double_elimination", n, pick);
    expect(winner).toBeTruthy();
    for (const [team, lost] of losses) {
      if (team === winner) expect(lost, team).toBeLessThan(2);
      else expect(lost, team).toBe(2);
    }
  });

  it("never puts two byes in one first match", () => {
    const [first] = buildBracket("single_elimination", names(n));
    for (const m of first.matches) expect([m.team1, m.team2]).not.toEqual(["BYE", "BYE"]);
  });
});

describe("byes", () => {
  it("advance their team as the bracket is made, spread over both halves", () => {
    const [first, second] = buildBracket("single_elimination", names(6));
    const byes = first.matches.map((m, i) => (m.team2 === "BYE" ? i : -1)).filter((i) => i >= 0);
    expect(byes).toEqual([0, 2]);
    expect(first.matches[0].winner).toBe("Team 1");
    expect(second.matches[0].team1).toBe("Team 1");
  });
});

describe("the grand final", () => {
  const lastTwo = (rounds: BracketRound[]) => rounds[rounds.length - 1].matches;
  const toFinal = () => {
    let rounds = buildBracket("double_elimination", names(4));
    while (!matchPlayable(lastTwo(rounds)[0])) {
      const { ri, m } = playable(rounds)[0];
      rounds = advanceWinner(rounds, ri, m.id, m.team1, 1, 0, "double_elimination");
    }
    return rounds;
  };
  const win = (rounds: BracketRound[], match: number, first: boolean) => {
    const m = lastTwo(rounds)[match];
    return advanceWinner(rounds, rounds.length - 1, m.id, first ? m.team1 : m.team2, first ? 1 : 0, first ? 0 : 1, "double_elimination");
  };

  it("ends it when the unbeaten team wins", () => {
    const rounds = win(toFinal(), 0, true);
    expect(champion(rounds, "double_elimination")).toBe(lastTwo(rounds)[0].team1);
    expect(matchPlayable(lastTwo(rounds)[1])).toBe(false);
  });

  it("is played again when the other team wins", () => {
    let rounds = win(toFinal(), 0, false);
    expect(champion(rounds, "double_elimination")).toBeNull();
    expect(matchPlayable(lastTwo(rounds)[1])).toBe(true);
    rounds = win(rounds, 1, false);
    expect(champion(rounds, "double_elimination")).toBe(lastTwo(rounds)[1].team2);
  });
});

describe("corrections and ties", () => {
  it("clears what followed from a corrected result", () => {
    let rounds = buildBracket("single_elimination", names(4));
    const report = (ri: number, i: number, winner: string, a: number, b: number) => {
      rounds = advanceWinner(rounds, ri, rounds[ri].matches[i].id, winner, a, b, "single_elimination");
    };
    report(0, 0, "Team 1", 1, 0);
    report(0, 1, "Team 3", 1, 0);
    report(1, 0, "Team 1", 1, 0);
    report(0, 0, "Team 2", 0, 1);
    expect(rounds[1].matches[0]).toMatchObject({ team1: "Team 2", team2: "Team 3", winner: null, score1: null });
  });

  it("keeps what did not change when the same result is entered again", () => {
    let rounds = buildBracket("single_elimination", names(4));
    rounds = advanceWinner(rounds, 0, "w-r1-0", "Team 1", 1, 0, "single_elimination");
    rounds = advanceWinner(rounds, 0, "w-r1-1", "Team 3", 1, 0, "single_elimination");
    rounds = advanceWinner(rounds, 1, "w-r2-0", "Team 1", 1, 0, "single_elimination");
    rounds = advanceWinner(rounds, 0, "w-r1-0", "Team 1", 3, 2, "single_elimination");
    expect(rounds[1].matches[0].winner).toBe("Team 1");
  });

  it.each(["single_elimination", "double_elimination"] as const)("records nothing for a tie (%s)", (type) => {
    const rounds = buildBracket(type, names(4));
    expect(advanceWinner(rounds, 0, "w-r1-0", "Team 1", 2, 2, type)).toEqual(rounds);
  });
});
