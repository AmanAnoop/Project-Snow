/**
 * Standard competition ranking ("1, 2, 2, 4"): equal scores share a rank and
 * the next distinct score skips the places taken by the tie.
 *
 * `items` must already be sorted best-first by the same score.
 */
export function competitionRanks<T>(items: readonly T[], score: (item: T) => number | string): number[] {
  const ranks: number[] = [];
  items.forEach((item, i) => {
    if (i > 0 && score(item) === score(items[i - 1])) ranks.push(ranks[i - 1]);
    else ranks.push(i + 1);
  });
  return ranks;
}

/** Same as `competitionRanks`, keyed by id. */
export function rankMap<T>(items: readonly T[], id: (item: T) => string, score: (item: T) => number | string): Map<string, number> {
  const ranks = competitionRanks(items, score);
  return new Map(items.map((item, i) => [id(item), ranks[i]]));
}
