import * as React from "react";
import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils";

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div className={cn("ds-skeleton", className)} style={style} aria-hidden />;
}

/** @deprecated Prefer a Skeleton shaped like the content. */
export function Spinner({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const px = size === "sm" ? 16 : size === "lg" ? 32 : 24;
  return <span role="status" aria-label="Loading" className="inline-block animate-spin rounded-full border-2 border-border border-r-transparent" style={{ width: px, height: px }} />;
}

const alertVariants = cva("rounded-card border px-4 py-3", {
  variants: {
    type: {
      info: "border-[color-mix(in_srgb,var(--color-info)_25%,var(--color-border))] bg-[color-mix(in_srgb,var(--color-info)_6%,var(--color-bg))]",
      success: "border-[color-mix(in_srgb,var(--color-success)_25%,var(--color-border))] bg-[color-mix(in_srgb,var(--color-success)_7%,var(--color-bg))]",
      warning: "border-[color-mix(in_srgb,var(--color-warning)_30%,var(--color-border))] bg-[color-mix(in_srgb,var(--color-warning)_8%,var(--color-bg))]",
      error: "border-[color-mix(in_srgb,var(--color-error)_30%,var(--color-border))] bg-[color-mix(in_srgb,var(--color-error)_6%,var(--color-bg))]",
    },
  },
  defaultVariants: { type: "info" },
});

interface AlertProps {
  type?: "info" | "success" | "warning" | "error";
  title: string;
  description?: string;
  /** What the person can do about it. */
  action?: React.ReactNode;
  className?: string;
}

export function Alert({ type = "info", title, description, action, className }: AlertProps) {
  return (
    <div className={cn(alertVariants({ type }), className)} role={type === "error" ? "alert" : "status"}>
      <p className="text-sm font-medium text-foreground">{title}</p>
      {description && <p className="mt-1 text-[13px] leading-relaxed text-muted">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

interface EmptyStateProps {
  /** Kept for existing callers; shown small, never as the main thing. */
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

/** Short, left-aligned, and only as tall as its text: an empty section must not be a big empty box. */
export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn("flex items-start gap-3 py-4", className)}>
      {icon && <span className="mt-0.5 shrink-0 text-tertiary [&_svg]:size-4">{icon}</span>}
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{title}</p>
        {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </div>
  );
}

/**
 * When a refresh failed and what is on the screen is from before. Stays until
 * a refresh works, because a message that disappears is easy to miss.
 */
export function OutOfDate({ show, onRetry, what = "This list" }: { show: boolean; onRetry: () => void; what?: string }) {
  if (!show) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 rounded-card border border-warning px-4 py-1 text-sm">
      <span className="py-2 font-medium text-foreground">{what} may be out of date. The last refresh didn&apos;t work.</span>
      <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-4">Try again</button>
    </div>
  );
}

/** Use when loading failed. Always offers a way to try again. */
export function ErrorState({ title = "Could not load this", description, onRetry, className }: { title?: string; description?: string; onRetry?: () => void; className?: string }) {
  return (
    <Alert
      type="error"
      title={title}
      description={description ?? "Check your connection and try again."}
      className={className}
      action={
        onRetry ? (
          <button type="button" onClick={onRetry} className="-my-2 inline-flex min-h-11 items-center text-[13px] font-medium text-foreground underline underline-offset-4">
            Try again
          </button>
        ) : undefined
      }
    />
  );
}

interface ProgressBarProps {
  value: number;
  max?: number;
  /** Kept for existing callers; the bar always uses the chapter color. */
  color?: "green" | "blue" | "yellow" | "red" | "purple";
  size?: "sm" | "md";
  label?: string;
  /** What the bar measures, for screen readers, when there is no visible `label`. */
  ariaLabel?: string;
  className?: string;
}

export function ProgressBar({ value, max = 100, size = "sm", label, ariaLabel, className }: ProgressBarProps) {
  const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      {label && (
        <div className="flex justify-between text-xs text-muted">
          <span>{label}</span>
          <span className="font-mono tabular-nums">{pct}%</span>
        </div>
      )}
      <div className={cn("overflow-hidden rounded-full bg-bg-subtle", size === "sm" ? "h-1" : "h-2")} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label ?? ariaLabel}>
        <div className="h-full rounded-full bg-primary transition-[width] duration-slow ease-out-soft" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Full-page loading placeholder: header, figures, then rows. */
export function PageSkeleton({ stats = 4, rows = 3, className }: { stats?: number; rows?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-6", className)} aria-busy="true" aria-label="Loading page">
      <div className="flex flex-col gap-2 border-b border-border pb-4">
        <Skeleton style={{ height: 22, width: "min(220px, 60%)" }} />
        <Skeleton style={{ height: 12, width: "min(320px, 80%)" }} />
      </div>
      {stats > 0 && (
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
          {Array.from({ length: stats }).map((_, i) => (
            <div key={i}>
              <Skeleton style={{ height: 11, width: 72, marginBottom: 10 }} />
              <Skeleton style={{ height: 26, width: 88 }} />
            </div>
          ))}
        </div>
      )}
      <div>
        {Array.from({ length: rows * 2 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 border-b border-border py-3">
            <Skeleton style={{ height: 24, width: 24, borderRadius: "50%" }} />
            <Skeleton style={{ height: 12, width: `${55 - (i % 3) * 12}%` }} />
            <Skeleton style={{ height: 12, width: 56, marginLeft: "auto" }} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Loading rows: faces and one line each, for lists of people or records. */
export function RowsSkeleton({ rows = 5, faces = true }: { rows?: number; faces?: boolean }) {
  return (
    <div aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex min-h-12 items-center gap-3 border-b border-border py-2">
          {faces && <Skeleton style={{ height: 28, width: 28, borderRadius: "50%" }} />}
          <Skeleton style={{ height: 12, width: `${60 - (i % 3) * 12}%` }} />
          <Skeleton style={{ height: 12, width: 48, marginLeft: "auto" }} />
        </div>
      ))}
    </div>
  );
}

/** Loading cards, for boards, photos and cards in a grid. */
export function CardsSkeleton({ cards = 4, height = 120 }: { cards?: number; height?: number }) {
  return (
    <div aria-hidden className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {Array.from({ length: cards }).map((_, i) => <Skeleton key={i} style={{ height, borderRadius: "var(--radius-card)" }} />)}
    </div>
  );
}

interface LoadViewProps {
  loading: boolean;
  /** True, or a sentence that is safe to show. Never a raw server message. */
  error?: boolean | string | null;
  onRetry?: () => void;
  /** Pass an `EmptyState` when there is nothing, otherwise false. */
  empty?: React.ReactNode;
  /** Shaped like the content. Rows by default. */
  skeleton?: React.ReactNode;
  errorTitle?: string;
  children: React.ReactNode;
}

/**
 * Loading, failed, empty or the content, always in that order of truth: a
 * failed load is never shown as "nothing here".
 *
 *   <LoadView loading={loading} error={failed} onRetry={load} empty={rows.length === 0 && <EmptyState title="No tasks yet" />}>
 *     {rows.map(...)}
 *   </LoadView>
 */
export function LoadView({ loading, error, onRetry, empty, skeleton, errorTitle, children }: LoadViewProps) {
  if (loading) return <div role="status" aria-busy="true"><span className="sr-only">Loading</span>{skeleton ?? <RowsSkeleton />}</div>;
  if (error) return <ErrorState title={errorTitle} description={typeof error === "string" ? error : undefined} onRetry={onRetry} />;
  if (empty) return <>{empty}</>;
  return <>{children}</>;
}
