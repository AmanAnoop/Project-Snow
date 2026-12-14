import { cn } from "@/lib/utils";
import { avatarHue, avatarInitials } from "@/lib/avatar";

export { avatarHue, avatarInitials };

export interface AvatarProps {
  name: string;
  src?: string | null;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  className?: string;
  /** On dark chrome: light initials on a subtle surface. */
  variant?: "default" | "chrome";
}

const avatarSizes = { xs: 20, sm: 28, md: 36, lg: 48, xl: 64 };

export function Avatar({ name, src, size = "md", className, variant = "default" }: AvatarProps) {
  const px = avatarSizes[size];
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt={name.trim() || "User avatar"} width={px} height={px} className={cn("shrink-0 rounded-full object-cover", className)} style={{ width: px, height: px }} />
    );
  }
  const h = avatarHue(name);
  return (
    <span
      role="img"
      aria-label={name.trim() || "User avatar"}
      className={cn("ds-avatar inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold leading-none", className)}
      data-variant={variant}
      style={{ width: px, height: px, fontSize: Math.max(9, Math.round(px * 0.38)), ["--avatar-hue" as string]: h }}
    >
      {avatarInitials(name)}
    </span>
  );
}

/** Overlapping faces with a "+N" for the rest. */
export function AvatarStack({ people, max = 4, size = "xs", className }: { people: Array<{ name: string; src?: string | null }>; max?: number; size?: AvatarProps["size"]; className?: string }) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  const px = avatarSizes[size];
  return (
    <span className={cn("inline-flex items-center", className)}>
      {shown.map((p, i) => (
        <Avatar key={`${p.name}-${i}`} name={p.name} src={p.src} size={size} className={cn("ring-2 ring-bg", i > 0 && "-ml-1.5")} />
      ))}
      {extra > 0 && (
        <span className="-ml-1.5 inline-flex items-center justify-center rounded-full bg-bg-subtle font-semibold text-muted ring-2 ring-bg" style={{ width: px, height: px, fontSize: Math.max(9, Math.round(px * 0.36)) }}>
          +{extra}
        </span>
      )}
    </span>
  );
}

interface MemberIdentityProps {
  name: string;
  src?: string | null;
  subtitle?: string;
  size?: AvatarProps["size"];
  avatarVariant?: AvatarProps["variant"];
  className?: string;
}

export function MemberIdentity({ name, src, subtitle, size = "sm", avatarVariant = "default", className }: MemberIdentityProps) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <Avatar name={name} src={src} size={size} variant={avatarVariant} />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-foreground">{name}</p>
        {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
      </div>
    </div>
  );
}
