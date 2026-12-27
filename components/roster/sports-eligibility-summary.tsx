"use client";

import Link from "next/link";
import { Card } from "@/components/ui";
import { useTeamEligibility } from "@/hooks/use-team-eligibility";
import { eligibilityIssueLabel } from "@/lib/sports-eligibility";

export function SportsEligibilitySummary({ orgId }: { orgId: string }) {
  const players = useTeamEligibility(orgId);
  if (!players) return null;
  const blocked = players.filter((p) => !p.eligible);

  return (
    <Card padding="sm" className="border-sports-200 dark:border-sports-800 bg-sports-50/30 dark:bg-sports-950/20">
      <p className="type-label" style={{ marginBottom: 8 }}>Travel eligibility</p>
      <p className="text-sm">
        <strong>{players.length - blocked.length}</strong> players travel-ready · <strong>{blocked.length}</strong> need attention
      </p>
      {blocked.length > 0 && (
        <details className="mt-1" open={blocked.length <= 5}>
          <summary className="text-xs text-muted-foreground cursor-pointer">Who, and why</summary>
          <ul className="mt-1 space-y-1">
            {blocked.map((p) => (
              <li key={p.id} className="text-xs">
                <span className="font-medium">{p.name}</span>
                <span className="text-muted-foreground"> — {p.issues.map(eligibilityIssueLabel).join(", ")}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <Link href="/travel" className="text-xs text-sports-600 hover:underline mt-2 inline-block">
        Manage travel →
      </Link>
    </Card>
  );
}
