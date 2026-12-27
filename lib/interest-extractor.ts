export interface ExtractedProfile {
  interests: string[];
  traits: string[];
  summary: string;
}

/**
 * Interest tags from a pasted bio, by keyword. No model: what comes out is
 * saved straight to the recruit, and AI here only drafts.
 */
export async function extractInterestsFromBio(
  bioText: string,
  context?: { fullName?: string; major?: string; hometown?: string },
): Promise<ExtractedProfile> {
  const trimmed = bioText.trim();
  return trimmed ? extractInterestsHeuristic(trimmed, context) : { interests: [], traits: [], summary: "" };
}

function normalizeTags(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const tag = item.toLowerCase().trim().replace(/\s+/g, " ");
    if (!tag || tag.length > 40 || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out.slice(0, 20);
}

/** Keyword matching */
export function extractInterestsHeuristic(
  bioText: string,
  context?: { fullName?: string; major?: string; hometown?: string },
): ExtractedProfile {
  const lower = bioText.toLowerCase();
  const dictionary = [
    "basketball", "football", "soccer", "baseball", "volleyball", "tennis", "golf",
    "fitness", "gym", "running", "hiking", "skiing", "surfing",
    "music", "guitar", "piano", "singing", "dj",
    "photography", "art", "design", "fashion",
    "finance", "business", "entrepreneur", "marketing", "accounting",
    "engineering", "computer", "coding", "tech",
    "biology", "pre-med", "nursing", "psychology",
    "philanthropy", "volunteer", "community",
    "travel", "food", "cooking", "coffee",
    "family", "friends", "faith",
  ];

  const interests = dictionary.filter((w) => lower.includes(w));
  if (context?.major) {
    const major = context.major.toLowerCase();
    if (major.includes("business") || major.includes("finance")) interests.push("business");
    if (major.includes("engineer") || major.includes("computer")) interests.push("tech");
  }

  return {
    interests: normalizeTags(interests),
    traits: [],
    summary: interests.length
      ? `Interests detected from bio: ${interests.slice(0, 5).join(", ")}.`
      : "Bio saved; add interests manually for better matching.",
  };
}
