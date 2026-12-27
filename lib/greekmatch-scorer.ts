export interface GreekMatchProfile {
  user_id: string;
  interests: string[];
  major: string | null;
  graduation_year: number | null;
  /** Not used in the score. */
  gender?: string | null;
}

function normalizeInterest(s: string): string {
  return s.trim().toLowerCase();
}

/** Score 0–90 for how much two GreekMatch profiles share. Gender plays no part. */
export function scoreGreekMatch(
  viewer: GreekMatchProfile,
  candidate: GreekMatchProfile,
): { score: number | null; sharedInterests: string[] } {
  const viewerInterests = (viewer.interests ?? []).map(normalizeInterest).filter(Boolean);
  const candidateInterests = (candidate.interests ?? []).map(normalizeInterest).filter(Boolean);

  const shared = viewerInterests.filter((i) => candidateInterests.includes(i));
  const union = new Set([...viewerInterests, ...candidateInterests]);
  const interestScore = union.size > 0 ? (shared.length / union.size) * 55 : 0;

  let majorScore = 0;
  if (viewer.major && candidate.major) {
    const a = viewer.major.trim().toLowerCase();
    const b = candidate.major.trim().toLowerCase();
    if (a === b) majorScore = 20;
    else if (a.split(/\s+/)[0] === b.split(/\s+/)[0]) majorScore = 10;
  }

  let yearScore = 0;
  if (viewer.graduation_year && candidate.graduation_year) {
    const diff = Math.abs(viewer.graduation_year - candidate.graduation_year);
    if (diff === 0) yearScore = 15;
    else if (diff <= 1) yearScore = 10;
    else if (diff <= 2) yearScore = 5;
  }

  // With fewer than two things to compare, a number would mean nothing.
  const compared = [
    viewerInterests.length && candidateInterests.length,
    viewer.major?.trim() && candidate.major?.trim(),
    viewer.graduation_year && candidate.graduation_year,
  ].filter(Boolean).length;
  const raw = interestScore + majorScore + yearScore;
  return {
    score: compared < 2 ? null : Math.min(100, Math.round(raw)),
    sharedInterests: shared,
  };
}

export function rankGreekMatchCandidates<T extends GreekMatchProfile>(
  viewer: GreekMatchProfile,
  candidates: T[],
): Array<T & { matchScore: number | null; sharedInterests: string[] }> {
  return candidates
    .map((c) => {
      const { score, sharedInterests } = scoreGreekMatch(viewer, c);
      return { ...c, matchScore: score, sharedInterests };
    })
    .sort((a, b) => (b.matchScore ?? -1) - (a.matchScore ?? -1));
}
