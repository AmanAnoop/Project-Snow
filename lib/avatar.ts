/** Stable hue per person, so the same member is the same color everywhere. */
export function avatarHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

export function avatarInitials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      // Skip words that do not start with a letter or digit, like "(President)".
      .map((n) => (/^[\p{L}\p{N}]/u.test(n) ? n[0] : ""))
      .join("")
      .toUpperCase()
      .slice(0, 2) || "?"
  );
}
