/**
 * Big/Little suggestions, each with its reasons.
 *
 * With new members on the roster they are the littles and everyone else is a
 * possible big; with none, anyone without a big may be a little. Each person is
 * in one suggestion at most, best matches first. A pair counts only while both
 * people are on the roster, and nobody is put under their own little.
 */

export interface Candidate {
  id: string;
  full_name: string;
  membership_status?: string | null;
  interests?: string[] | null;
  major?: string | null;
  hometown?: string | null;
  class_year?: string | number | null;
}

export interface Pair {
  big_id: string;
  little_id: string;
}

const same = (a: unknown, b: unknown) => Boolean(a) && Boolean(b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

export function compatibility(big: Candidate, little: Candidate): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;
  const shared = (big.interests ?? []).filter((i) => (little.interests ?? []).some((j) => same(i, j)));
  if (shared.length) {
    score += shared.length * 10;
    reasons.push(`Shared interests: ${shared.join(", ")}`);
  }
  if (same(big.major, little.major)) {
    score += 15;
    reasons.push(`Same major: ${big.major}`);
  }
  if (same(big.hometown, little.hometown)) {
    score += 10;
    reasons.push(`Same hometown: ${big.hometown}`);
  }
  if (same(big.class_year, little.class_year)) {
    score += 8;
    reasons.push(`Same class year: ${big.class_year}`);
  }
  return { score: Math.min(100, score), reasons: reasons.length ? reasons : ["Nothing in common on their profiles yet"] };
}

export function suggestPairs<T extends Candidate>(members: T[], matches: Pair[]) {
  const roster = members.filter((m) => m.membership_status === "active" || m.membership_status === "new_member");
  const onRoster = new Set(members.map((m) => m.id));
  const current = matches.filter((m) => onRoster.has(m.big_id) && onRoster.has(m.little_id));
  const hasLittle = new Set(current.map((m) => m.big_id));
  const bigOf = new Map(current.map((m) => [m.little_id, m.big_id]));

  const anyNew = roster.some((m) => m.membership_status === "new_member");
  const littles = roster.filter((m) => !bigOf.has(m.id) && (!anyNew || m.membership_status === "new_member"));
  const bigs = roster.filter((m) => !hasLittle.has(m.id) && (!anyNew || m.membership_status === "active"));

  const options = littles
    .flatMap((little) => bigs.filter((big) => big.id !== little.id).map((big) => ({ big, little, ...compatibility(big, little) })))
    .sort((a, b) => b.score - a.score || a.little.full_name.localeCompare(b.little.full_name) || a.big.full_name.localeCompare(b.big.full_name));

  /** Is `person` already above `of`? */
  const above = (person: string, of: string) => {
    const seen = new Set<string>();
    for (let at = bigOf.get(of); at && !seen.has(at); at = bigOf.get(at)) {
      if (at === person) return true;
      seen.add(at);
    }
    return false;
  };

  const suggestions: typeof options = [];
  const usedBig = new Set<string>();
  for (const option of options) {
    const { big, little } = option;
    if (usedBig.has(big.id) || suggestions.some((s) => s.little.id === little.id) || above(little.id, big.id)) continue;
    suggestions.push(option);
    usedBig.add(big.id);
    bigOf.set(little.id, big.id);
  }
  const without = littles.filter((l) => !bigOf.has(l.id));
  // With no new members, someone who was just made a big isn't waiting for one.
  return { suggestions, without: anyNew ? without : without.filter((l) => !usedBig.has(l.id)) };
}
