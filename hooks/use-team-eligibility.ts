"use client";

import { useEffect, useState } from "react";
import type { EligibilityIssue } from "@/lib/sports-eligibility";

export interface PlayerEligibility {
  id: string;
  name: string;
  eligible: boolean;
  issues: EligibilityIssue[];
}

/** The team's eligibility, or null while loading and for people who may not see it. */
export function useTeamEligibility(orgId: string | null | undefined): PlayerEligibility[] | null {
  const [players, setPlayers] = useState<PlayerEligibility[] | null>(null);
  useEffect(() => {
    let current = true;
    setPlayers(null);
    if (!orgId) return;
    void fetch(`/api/sports/eligibility?org_id=${encodeURIComponent(orgId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => { if (current) setPlayers(body?.players ?? null); })
      .catch(() => {});
    return () => { current = false; };
  }, [orgId]);
  return players;
}
