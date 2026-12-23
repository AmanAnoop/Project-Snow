/**
 * Possible matches for a name typed at the door, among invited recruits.
 * The officer picks one (or none): a first name alone never checks anyone in
 * by itself, and a recruit with no saved name never matches.
 */
export interface WalkInCandidate {
  id: string;
  name: string | null | undefined;
}

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9' -]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function walkInMatches<T extends WalkInCandidate>(typed: string, candidates: T[], limit = 6): T[] {
  const query = normalize(typed);
  if (!query) return [];
  const firstTyped = query.split(" ")[0];

  const scored: Array<{ candidate: T; score: number }> = [];
  for (const candidate of candidates) {
    const name = normalize(candidate.name ?? "");
    if (!name) continue;
    const first = name.split(" ")[0];
    let score = 0;
    if (name === query) score = 3;
    else if (name.startsWith(`${query} `) || name.startsWith(query)) score = 2;
    else if (first === firstTyped) score = 1;
    if (score > 0) scored.push({ candidate, score });
  }

  return scored
    .sort((a, b) => b.score - a.score || normalize(a.candidate.name ?? "").localeCompare(normalize(b.candidate.name ?? "")))
    .slice(0, limit)
    .map((s) => s.candidate);
}
