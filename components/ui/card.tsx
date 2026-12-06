import * as React from "react";
import { cn } from "@/lib/utils";

interface CardProps {
  className?: string;
  children: React.ReactNode;
  padding?: "none" | "sm" | "md" | "lg";
  onClick?: () => void;
}

const padClass = { none: "p-0", sm: "p-4", md: "p-5", lg: "px-8 py-6" };

/**
 * A bordered surface. Use it when the box itself is the thing (a form, a
 * record, a dialog body). For lists and page sections prefer `Section`,
 * which separates with a hairline instead of a box.
 */
export function Card({ className, children, padding = "md", onClick }: CardProps) {
  return (
    <div
      onClick={onClick}
      className={cn(
        "ds-card rounded-card border border-border bg-bg-raised shadow-none",
        padClass[padding],
        onClick && "cursor-pointer transition-colors duration-fast hover:bg-bg-subtle",
        className,
      )}
    >
      {children}
    </div>
  );
}

interface CardHeaderProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
  /** Kept for existing callers; decorative icons are no longer drawn. */
  icon?: React.ReactNode;
  className?: string;
}

export function CardHeader({ title, description, action, className }: CardHeaderProps) {
  return (
    <div className={cn("mb-3 flex items-start justify-between gap-4", className)}>
      <div className="min-w-0 flex-1">
        <h2 className="text-[13px] font-medium text-muted">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-tertiary">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/** A page section: small muted label, hairline, content. No box. */
export function Section({ title, count, action, children, className }: { title: string; count?: number; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0", className)}>
      <div className="flex items-center justify-between gap-3 border-b border-border pb-2">
        <h2 className="flex items-center gap-1.5 text-xs font-medium text-muted">
          {title}
          {count !== undefined && <span className="text-tertiary">{count}</span>}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}
