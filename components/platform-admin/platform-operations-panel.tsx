"use client";

import { useEffect, useState } from "react";
import { EmptyState, ErrorState, PageSkeleton, Section } from "@/components/ui";

type Operations = {
  missing: Array<{ key: string; label: string }>;
  jobs: Array<{ job: string; late: boolean; lastRun: string | null }>;
  errors: Array<{ id: string; job: string; finished_at: string }>;
  alerts: Array<{ id: string; job: string; opened_at: string }>;
};

function time(value: string) {
  return new Date(value).toLocaleString();
}

function label(job: string) {
  return job.replaceAll("-", " ");
}

export function PlatformOperationsPanel() {
  const [state, setState] = useState<Operations | null>(null);
  const [failed, setFailed] = useState(false);
  async function load() {
    setFailed(false);
    try {
      const response = await fetch("/api/platform-admin/operations", { cache: "no-store" });
      if (!response.ok) throw new Error();
      setState(await response.json());
    } catch {
      setFailed(true);
    }
  }

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  if (failed) return <ErrorState title="Could not load platform setup" onRetry={load} />;
  if (!state) return <PageSkeleton />;

  return (
    <div className="space-y-6">
      <Section title="Missing settings">
        {state.missing.length === 0 ? <EmptyState title="All listed settings are set" /> :
          state.missing.map((item) => (
            <p key={item.key} className="break-words border-b border-border py-2 text-sm">{item.label} ({item.key})</p>
          ))}
      </Section>
      <Section title="Open job alerts" count={state.alerts.length}>
        {state.alerts.length === 0 ? <EmptyState title="No job alerts" /> :
          state.alerts.map((alert) => (
            <p key={alert.id} className="border-b border-border py-2 text-sm">
              <span className="capitalize">{label(alert.job)}</span> stopped running. Opened {time(alert.opened_at)}.
            </p>
          ))}
      </Section>
      <Section title="Scheduled jobs">
        {state.jobs.map((job) => (
          <p key={job.job} className="border-b border-border py-2 text-sm">
            <span className="capitalize">{label(job.job)}</span> · {job.late ? "Late" : "On schedule"} ·{" "}
            {job.lastRun ? `Last finished ${time(job.lastRun)}` : "No completed run yet"}
          </p>
        ))}
      </Section>
      <Section title="Recent job errors">
        {state.errors.length === 0 ? <EmptyState title="No recent job errors" /> :
          state.errors.map((error) => (
            <p key={error.id} className="border-b border-border py-2 text-sm">
              <span className="capitalize">{label(error.job)}</span> could not finish at {time(error.finished_at)}.
            </p>
          ))}
      </Section>
    </div>
  );
}
