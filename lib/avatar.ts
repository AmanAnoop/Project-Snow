/** Stable hue per person, so the same member is the same color everywhere. */
export function avatarHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

export function avatarInitials(name: string): string {
  return (
    name
      // Drop bracketed notes like "(Demo President)" before taking initials.
      .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
      .trim()
      .split(/\s+/)
      .map((n) => (/^[\p{L}\p{N}]/u.test(n) ? n[0] : ""))
      .join("")
      .toUpperCase()
      .slice(0, 2) || "?"
  );
}
