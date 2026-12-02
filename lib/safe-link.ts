/**
 * Returns the link only when it is an in-app path ("/events/123").
 * Rejects absolute URLs, protocol-relative URLs ("//host") and script URLs.
 */
export function safeInternalPath(link: string | null | undefined): string | null {
  if (typeof link !== "string") return null;
  const trimmed = link.trim();
  if (!/^\/[^/\\]/.test(trimmed) && trimmed !== "/") return null;
  return trimmed;
}
