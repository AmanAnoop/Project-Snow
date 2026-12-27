/** Which answers a chapter may give a shared event proposal. The database holds the same rule (migration 340). */
export const PROPOSAL_ANSWERS = ["accepted", "declined", "counter_proposed", "cancelled"] as const;
export type ProposalAnswer = (typeof PROPOSAL_ANSWERS)[number];

export function proposalAnswers(
  proposal: { proposing_org_id: string; target_org_id: string; status: string },
  orgId: string,
): ProposalAnswer[] {
  const sent = proposal.proposing_org_id === orgId;
  if (!sent && proposal.target_org_id !== orgId) return [];
  switch (proposal.status) {
    case "pending": return sent ? ["cancelled"] : ["accepted", "declined", "counter_proposed"];
    // Suggested changes are answered by the chapter that proposed.
    case "counter_proposed": return sent ? ["accepted", "declined", "cancelled"] : ["declined"];
    // Either chapter can still withdraw.
    case "accepted": return sent ? ["cancelled"] : ["declined"];
    default: return [];
  }
}
