import { cn } from "@/lib/utils";

export interface ProgressRingProps {
  value: number;
  goal: number;
  /** "Service hours" */
  label: string;
  /** What gets you there: "2 more hours by May 1" */
  next?: string;
  format?: (n: number) => string;
  size?: number;
  className?: string;
}

/** A clear goal and what gets you there. The number stays true past the goal; only the ring stops at full. */
export function ProgressRing({ value, goal, label, next, format = (n) => n.toLocaleString("en-US"), size = 96, className }: ProgressRingProps) {
  const part = goal > 0 ? Math.max(0, Math.min(1, value / goal)) : 0;
  const stroke = Math.max(6, Math.round(size / 12));
  const r = (size - stroke) / 2;
  const around = 2 * Math.PI * r;
  const text = goal > 0 ? `${format(value)} of ${format(goal)}` : format(value);
  return (
    <div className={cn("flex items-center gap-4", className)}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        // Rounded down, so it never says 100% early.
        aria-valuenow={Math.floor(part * 100)}
        aria-valuetext={text}
        className="relative shrink-0"
        style={{ width: size, height: size }}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden className="-rotate-90">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-border)" strokeWidth={stroke} />
          {part > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-org-text)" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={around} strokeDashoffset={around * (1 - part)} />}
        </svg>
        <span aria-hidden className="absolute inset-0 flex items-center justify-center text-lg font-semibold tracking-tight tabular-nums">{format(value)}</span>
      </div>
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{label}</p>
        <p className="text-[13px] text-muted" aria-hidden>{text}</p>
        {next && <p className="mt-0.5 text-[13px] text-foreground">{next}</p>}
      </div>
    </div>
  );
}
