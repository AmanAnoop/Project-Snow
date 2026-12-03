import { NextResponse, type NextRequest } from "next/server";
import { friendlyAuthError } from "@/lib/auth-errors";
import { isOAuthProviderEnabled, requestOrigin, safeNextPath } from "@/lib/auth-providers";
import { validateSupabaseServerConfig } from "@/lib/supabase/public-config";
import { createSupabaseRouteHandlerClient } from "@/lib/supabase/route-handler";

/** Start social sign-in: redirects to the provider. */
export async function GET(request: NextRequest) {
  const origin = requestOrigin(request);
  const toLogin = (query: string) => NextResponse.redirect(new URL(`/login?${query}`, origin));

  const config = validateSupabaseServerConfig();
  if (!config.ok) return toLogin("error=supabase_not_configured");

  const { searchParams } = request.nextUrl;
  const provider = searchParams.get("provider")?.toLowerCase();
  const next = safeNextPath(searchParams.get("next"), "/home");

  if (!isOAuthProviderEnabled(provider)) return toLogin("error=oauth_invalid_provider");

  try {
    const supabase = await createSupabaseRouteHandlerClient();
    // Must be the host the browser is on: the login is completed with a
    // cookie stored for this host. A configured app URL or the Vercel
    // deployment host would send the user somewhere that cookie is missing.
    const redirectTo = `${origin}/auth/callback?next=${encodeURIComponent(next)}`;

    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo,
        skipBrowserRedirect: true,
        // Let people pick the account; do not force the consent screen on
        // every sign-in (nothing here uses a Google refresh token).
        ...(provider === "google" ? { queryParams: { prompt: "select_account" } } : {}),
      },
    });

    if (error) {
      return toLogin(`error=oauth&message=${encodeURIComponent(friendlyAuthError(error.message))}`);
    }
    if (!data?.url) return toLogin("error=oauth");

    return NextResponse.redirect(data.url);
  } catch (e) {
    console.error("[api/auth/oauth]", e);
    return toLogin("error=oauth");
  }
}
