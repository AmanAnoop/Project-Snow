import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils";

type BadgeColor = "green" | "red" | "yellow" | "blue" | "purple" | "orange" | "gray" | "emerald" | "pink" | "indigo";
type Tone = "success" | "error" | "warning" | "info" | "brand" | "neutral";

const toneOf: Record<BadgeColor, Tone> = {
  green: "success",
  emerald: "success",
  red: "error",
  yellow: "warning",
  orange: "warning",
  blue: "info",
  indigo: "info",
  purple: "brand",
  pink: "neutral",
  gray: "neutral",
};

export const badgeVariants = cva("inline-flex items-center gap-1 whitespace-nowrap rounded-sm px-1.5 py-0.5 text-[11px] font-medium leading-4", {
  variants: {
    tone: {
      success: "bg-[color-mix(in_srgb,var(--color-success)_12%,var(--color-bg))] text-success",
      error: "bg-[color-mix(in_srgb,var(--color-error)_10%,var(--color-bg))] text-error",
      warning: "bg-[color-mix(in_srgb,var(--color-warning)_12%,var(--color-bg))] text-warning",
      info: "bg-[color-mix(in_srgb,var(--color-info)_10%,var(--color-bg))] text-info",
      brand: "bg-[color-mix(in_srgb,var(--color-org-primary)_12%,var(--color-bg))] text-[var(--color-org-text)]",
      neutral: "bg-bg-subtle text-muted",
    },
  },
  defaultVariants: { tone: "neutral" },
});

interface BadgeProps {
  label: string;
  color?: BadgeColor;
  dot?: boolean;
  className?: string;
}

export function Badge({ label, color = "gray", dot, className }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ tone: toneOf[color] }), className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
      {label}
    </span>
  );
}
