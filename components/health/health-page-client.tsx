"use client";

import { getProductId } from "@/lib/org-product";
import { useOrg } from "@/hooks/use-org";
import { useState } from "react";
import { Heart, RefreshCw, TrendingUp } from "lucide-react";
import {
  Alert, Badge, Button, Card, CardHeader, ErrorState, PageHeader, ProgressBar, StatCard,
} from "@/components/ui";
import { healthScoreLabel, type HealthMetricKey, metricsNeedingWork } from "@/lib/health-score";

interface MetricMeta {
  score: number;
  hasData: boolean;
  detail?: string;
}

export interface HealthPageInitialData {
  composite: number | null;
  metricsUsed: number;
  metricsTotal: number;
  /** Some numbers could not be read, so the score may be off. */
  partial: boolean;
  meta: Partial<Record<HealthMetricKey, MetricMeta>>;
}

interface HealthPageClientProps {
  orgId: string;
  initial: HealthPageInitialData;
}

const labels: Record<HealthMetricKey, string> = {
  duesCollection: "Dues collection",
  recruitmentConversion: "Recruitment / tryout conversion",
  eventAttendance: "Event attendance",
  memberRetention: "Member retention",
  officerTaskCompletion: "Officer task completion",
  budgetHealth: "Budget health",
  complianceForms: "Forms compliance",
  reimbursementHealth: "Reimbursement processing",
  waiverCompletion: "Waiver completion (sports)",
};

export function HealthPageClient({ orgId, initial }: HealthPageClientProps) {
  const [composite, setComposite] = useState(initial.composite);
  const [metricsUsed, setMetricsUsed] = useState(initial.metricsUsed);
  const [metricsTotal, setMetricsTotal] = useState(initial.metricsTotal);
  const [meta, setMeta] = useState<Partial<Record<HealthMetricKey, MetricMeta>> | null>(initial.meta);
  const [partial, setPartial] = useState(initial.partial);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    setLoadError(false);
    try {
      const res = await fetch(`/api/health?org_id=${encodeURIComponent(orgId)}`);
      if (!res.ok) {
        setLoadError(true);
        return;
      }
      const data = await res.json();
      setComposite(data.composite ?? null);
      setMeta(data.meta ?? null);
      setMetricsUsed(data.metricsUsed ?? 0);
      setMetricsTotal(data.metricsTotal ?? 0);
      setPartial(Boolean(data.partial));
    } catch (err) {
      console.error("[health]", err);
      setLoadError(true);
    } finally {
      setRefreshing(false);
    }
  }

  const { orgType } = useOrg();
  const healthMeta = healthScoreLabel(composite);
  const needsWork = metricsNeedingWork(meta);

  return (
    <div className="ds-page-stack">
      <PageHeader
        title={{ greek: "Chapter health", sports: "Team health", club: "Club health", university: "Health" }[getProductId(orgType)]}
        action={
          <Button size="sm" variant="secondary" icon={<RefreshCw size={14} />} onClick={refresh} loading={refreshing}>
            Refresh
          </Button>
        }
      />

      {loadError && (
        <ErrorState title="The score didn't update" description="You're seeing the last one. Check your connection and try again." onRetry={() => void refresh()} />
      )}

      {partial && !loadError && (
        <Alert type="warning" title="This score may be off" description="Some of the numbers behind it didn't load. Tap Refresh to try again." />
      )}

      {composite === null && !loadError && !partial && (
        <Alert
          type="info"
          title="Not enough data yet"
          description="Add members, dues charges, events, or a budget to generate a meaningful health score."
        />
      )}

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <StatCard
          title="Composite score"
          value={composite ?? "—"}
          delta={healthMeta.label}
          deltaType={healthMeta.color === "green" ? "up" : healthMeta.color === "yellow" ? "neutral" : healthMeta.color === "gray" ? "neutral" : "down"}
          icon={<Heart size={18} />}
        />
        <StatCard
          title="Metrics with data"
          value={`${metricsUsed}/${metricsTotal}`}
          icon={<TrendingUp size={18} />}
        />
        <StatCard
          title="Needs work"
          value={metricsUsed ? needsWork.length : "—"}
          delta={needsWork.length ? needsWork.map((k) => labels[k]).join(", ") : metricsUsed ? "All scored areas at 60 or above" : undefined}
          deltaType={needsWork.length ? "down" : "neutral"}
          icon={<TrendingUp size={18} />}
        />
      </div>

      <Card>
        <CardHeader title="Score breakdown" icon={<Heart size={16} />} />
        {meta ? (
          <div className="space-y-4">
            {(Object.keys(labels) as HealthMetricKey[]).map((key) => {
              const m = meta[key];
              if (!m) return null;
              return (
                <div key={key}>
                  <div className="flex items-center justify-between mb-1 gap-2 flex-wrap">
                    <p className="text-sm font-medium">{labels[key]}</p>
                    {m.hasData ? (
                      <Badge label={`${m.score}/100`} color={m.score >= 80 ? "green" : m.score >= 60 ? "yellow" : "red"} />
                    ) : (
                      <Badge label="No data" color="gray" />
                    )}
                  </div>
                  {m.hasData ? (
                    <ProgressBar ariaLabel={`${labels[key]} score`} value={m.score} color={m.score >= 80 ? "green" : m.score >= 60 ? "yellow" : "red"} size="md" />
                  ) : (
                    <p className="text-xs text-muted-foreground">{m.detail ?? "Add chapter activity to measure this"}</p>
                  )}
                  {m.hasData && m.detail && (
                    <p className="text-xs text-muted-foreground mt-1">{m.detail}</p>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No score data available.</p>
        )}
      </Card>
    </div>
  );
}
