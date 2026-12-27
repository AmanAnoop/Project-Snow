"use client";

import { useEffect, useState } from "react";
import { EmptyState, ErrorState, PageSkeleton, Section } from "@/components/ui";

type Operations = {
  siteErrors: Array<{ fingerprint: string; place: string; kind: string; detail: string | null; times: number; first_at: string; last_at: string }> | null;
  missing: Array<{ key: string; label: string }>;
  jobs: Array<{ job: string; late: boolean; lastRun: string | null; counts: Record<string, number> | null }>;
  errors: Array<{ id: string; job: string; finished_at: string; error: string | null }>;
  alerts: Array<{ id: string; job: string; opened_at: string; reason: "late" | "failed" }>;
};

function time(value: string) {
  return new Date(value).toLocaleString();
}

function label(job: string) {
  return job.replaceAll("-", " ");
}

/** What the run did: " (marked overdue 3, notified 2)". Zeros are left out. */
function did(counts: Record<string, number> | null) {
  const parts = Object.entries(counts ?? {}).filter(([, n]) => n !== 0)
    .map(([name, n]) => `${name.replace(/([A-Z])/g, " $1").toLowerCase()} ${n}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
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
              <span className="capitalize">{label(alert.job)}</span> {alert.reason === "failed" ? "failed" : "stopped running"}. Opened {time(alert.opened_at)}.
            </p>
          ))}
      </Section>
      <Section title="Errors on the site" count={state.siteErrors?.length ?? 0}>
        {!state.siteErrors ? <EmptyState title="This list couldn't be read" /> : state.siteErrors.length === 0 ? <EmptyState title="No errors in the last 30 days" /> :
          state.siteErrors.map((error) => (
            <div key={error.fingerprint} className="border-b border-border py-2 text-sm">
              <p className="break-words font-medium">{error.place}</p>
              <p className="break-words text-muted">
                {error.kind}{error.detail ? `: ${error.detail}` : ""}. {error.times === 1 ? "Once" : `${error.times.toLocaleString()} times`}, last {time(error.last_at)}.
              </p>
            </div>
          ))}
      </Section>
      <Section title="Scheduled jobs">
        {state.jobs.map((job) => (
          <p key={job.job} className="border-b border-border py-2 text-sm">
            <span className="capitalize">{label(job.job)}</span> · {job.late ? "Needs a look" : "On schedule"} ·{" "}
            {job.lastRun ? `Last finished ${time(job.lastRun)}${did(job.counts)}` : "No completed run yet"}
          </p>
        ))}
      </Section>
      <Section title="Recent job errors">
        {state.errors.length === 0 ? <EmptyState title="No recent job errors" /> :
          state.errors.map((error) => (
            <p key={error.id} className="border-b border-border py-2 text-sm">
              <span className="capitalize">{label(error.job)}</span> could not finish at {time(error.finished_at)}.{error.error ? ` ${error.error}` : ""}
            </p>
          ))}
      </Section>
    </div>
  );
}
