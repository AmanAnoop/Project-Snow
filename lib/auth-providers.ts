/**
 * Which social sign-in providers are offered.
 *
 * Google is on. Apple is off unless NEXT_PUBLIC_APPLE_SIGNIN_ENABLED is
 * "true": it needs a paid Apple developer account, a Services ID and a key
 * configured in Supabase, and showing the button before that exists only
 * produces an error page.
 */
export type OAuthProvider = "google" | "apple";

export function isAppleSignInEnabled(): boolean {
  return String(process.env.NEXT_PUBLIC_APPLE_SIGNIN_ENABLED ?? "").trim().toLowerCase() === "true";
}

export function enabledOAuthProviders(): OAuthProvider[] {
  return isAppleSignInEnabled() ? ["google", "apple"] : ["google"];
}

export function isOAuthProviderEnabled(provider: string | null | undefined): provider is OAuthProvider {
  return enabledOAuthProviders().includes(String(provider ?? "").toLowerCase() as OAuthProvider);
}

/** Only same-site paths are accepted as a post-login destination. */
export function safeNextPath(next: string | null | undefined, fallback: string): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return fallback;
  return next;
}

/**
 * The origin the browser is actually on. The sign-in cookie that completes
 * an OAuth or email-link login is stored for this host, so the provider must
 * send the user back to the same one.
 */
export function requestOrigin(request: { headers: Headers; url: string }): string {
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (forwardedHost) {
    const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
    return `${proto}://${forwardedHost}`;
  }
  return new URL(request.url).origin;
}
