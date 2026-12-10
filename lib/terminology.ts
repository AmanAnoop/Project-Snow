/**
 * Words that depend on the kind of organization. Use these instead of
 * hard-coding "Fraternity", "Brotherhood" or "Sisterhood".
 */

export interface OrgTerms {
  /** "Fraternity", "Sorority", "Team", "Club", "Organization". */
  orgNoun: string;
  /** "chapter", "team", "club", "organization" — for sentences. */
  groupNoun: string;
  /** "Brotherhood", "Sisterhood", "Team bonding", "Community". */
  bond: string;
  /** Event type key for bonding events. */
  bondEventType: "brotherhood" | "sisterhood" | "social";
  /** "brother", "sister", "member". */
  memberNoun: string;
}

export function orgTerms(orgType: string | null | undefined): OrgTerms {
  switch (orgType) {
    case "fraternity":
      return { orgNoun: "Fraternity", groupNoun: "chapter", bond: "Brotherhood", bondEventType: "brotherhood", memberNoun: "brother" };
    case "sorority":
      return { orgNoun: "Sorority", groupNoun: "chapter", bond: "Sisterhood", bondEventType: "sisterhood", memberNoun: "sister" };
    case "club_sports":
      return { orgNoun: "Team", groupNoun: "team", bond: "Team bonding", bondEventType: "social", memberNoun: "member" };
    case "university":
      return { orgNoun: "University", groupNoun: "campus", bond: "Community", bondEventType: "social", memberNoun: "member" };
    default:
      return { orgNoun: "Organization", groupNoun: "organization", bond: "Community", bondEventType: "social", memberNoun: "member" };
  }
}

/** Event types with the bonding type that doesn't fit this org removed. */
export function withoutOtherBondType<T extends { value: string }>(types: T[], orgType: string | null | undefined): T[] {
  if (orgType === "fraternity") return types.filter((t) => t.value !== "sisterhood");
  if (orgType === "sorority") return types.filter((t) => t.value !== "brotherhood");
  return types;
}
