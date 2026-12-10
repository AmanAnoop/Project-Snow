"use client";

import type { CSSProperties, ReactNode } from "react";
import { hue, initials } from "./data";

/** Initials avatar; real member photos replace this once uploads exist. */
export function Avatar({ name, size = 32, tone = "vivid" }: { name: string; size?: number; tone?: "vivid" | "soft" | "mono" }) {
  const h = hue(name);
  const style: CSSProperties =
    tone === "vivid"
      ? { background: `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 40) % 360} 70% 42%))`, color: "#fff" }
      : tone === "soft"
        ? { background: `hsl(${h} 28% 90%)`, color: `hsl(${h} 35% 28%)` }
        : { background: "#111", color: "#fff" };
  return (
    <span className="lab-avatar" style={{ ...style, width: size, height: size, fontSize: Math.round(size * 0.38) }} aria-label={name} role="img">
      {initials(name)}
    </span>
  );
}

export function AvatarStack({ names, max = 4, size = 28, tone }: { names: string[]; max?: number; size?: number; tone?: "vivid" | "soft" | "mono" }) {
  const shown = names.slice(0, max);
  const extra = names.length - shown.length;
  return (
    <span className="lab-stack">
      {shown.map((n) => (
        <Avatar key={n} name={n} size={size} tone={tone} />
      ))}
      {extra > 0 && (
        <span className="lab-avatar lab-stack-more" style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}>
          +{extra}
        </span>
      )}
    </span>
  );
}

export function Phone({ label, children }: { label: string; children: ReactNode }) {
  return (
    <figure className="lab-frame">
      <div className="lab-phone">
        <div className="lab-phone-screen">{children}</div>
      </div>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

export function Desktop({ label, children }: { label: string; children: ReactNode }) {
  return (
    <figure className="lab-frame lab-frame-desktop">
      <div className="lab-desktop">
        <div className="lab-desktop-bar">
          <i />
          <i />
          <i />
        </div>
        <div className="lab-desktop-screen">{children}</div>
      </div>
      <figcaption>{label}</figcaption>
    </figure>
  );
}
