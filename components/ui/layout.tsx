import * as React from "react";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
  breadcrumb?: string;
  orgLabel?: string;
  className?: string;
}

export function PageHeader({ title, description, action, breadcrumb, orgLabel, className }: PageHeaderProps) {
  return (
    <header className={cn("ds-page-header flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-border pb-4", className)}>
      <div className="min-w-0">
        {(breadcrumb || orgLabel) && <p className="mb-1 text-xs text-muted">{[orgLabel, breadcrumb].filter(Boolean).join(" · ")}</p>}
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{title}</h1>
        {description && <p className="mt-1 text-[13px] text-muted">{description}</p>}
      </div>
      {action && <div className="ds-page-header-actions flex flex-wrap items-center gap-2">{action}</div>}
    </header>
  );
}

interface StatCardProps {
  title: string;
  value: string | number;
  delta?: string;
  deltaType?: "up" | "down" | "neutral";
  /** Kept for existing callers; decorative icons are no longer drawn. */
  icon?: React.ReactNode;
  className?: string;
  accent?: boolean;
}

/** A figure with a small label. No box: place several in a row divided by hairlines. */
export function StatCard({ title, value, delta, deltaType = "neutral", className, accent }: StatCardProps) {
  return (
    <div className={cn("min-w-0 py-1", className)}>
      <p className="text-xs font-medium text-muted">{title}</p>
      <p className={cn("mt-1 text-[26px] font-semibold leading-8 tracking-tight tabular-nums", accent ? "text-[var(--color-org-text)]" : "text-foreground")}>{value}</p>
      {delta && <p className={cn("mt-0.5 text-xs", deltaType === "up" ? "text-success" : deltaType === "down" ? "text-error" : "text-muted")}>{delta}</p>}
    </div>
  );
}

interface TabsProps {
  tabs: Array<{ id: string; label: string; count?: number }>;
  active: string;
  onChange: (id: string) => void;
  className?: string;
}

export function Tabs({ tabs, active, onChange, className }: TabsProps) {
  return (
    <div role="tablist" className={cn("flex gap-1 overflow-x-auto border-b border-border", className)}>
      {tabs.map((tab) => {
        const on = active === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(tab.id)}
            className={cn(
              "-mb-px flex min-h-10 shrink-0 items-center gap-1.5 border-b-2 px-3 [@media(pointer:coarse)]:min-h-11 text-[13px] font-medium transition-colors duration-fast",
              on ? "border-foreground text-foreground" : "border-transparent text-muted hover:text-foreground",
            )}
          >
            {tab.label}
            {tab.count !== undefined && <span className="font-mono text-[11px] text-tertiary">{tab.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
