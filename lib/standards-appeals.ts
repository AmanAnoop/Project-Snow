export const APPEAL_DECISIONS = [
  { value: "upheld", label: "The decision stands" },
  { value: "changed", label: "The decision changes" },
  { value: "overturned", label: "The decision is overturned" },
] as const;

export function appealDecisionLabel(decision: string): string {
  return APPEAL_DECISIONS.find((d) => d.value === decision)?.label ?? "Answered";
}
