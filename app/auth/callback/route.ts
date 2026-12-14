import { NextResponse, type NextRequest } from "next/server";
import { friendlyAuthError } from "@/lib/auth-errors";
import { requestOrigin, safeNextPath } from "@/lib/auth-providers";
import { ensureUserProfile } from "@/lib/ensure-user-profile";
import { isSupabaseConfigured } from "@/lib/supabase/public-config";
import { createSupabaseRouteHandlerClient } from "@/lib/supabase/route-handler";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Where Google (and any email link that still uses a one-time code) sends
 * the user back. Exchanges the code for a session, makes sure the account has
 * a profile row, then continues to `next`. People with no chapter yet are
 * taken to onboarding by /home.
 */
export async function GET(request: NextRequest) {
  const origin = requestOrigin(request);
  const { searchParams } = request.nextUrl;
  const next = safeNextPath(searchParams.get("next"), "/home");
  const toLogin = (query: string) => NextResponse.redirect(new URL(`/login?${query}`, origin));

  if (!isSupabaseConfigured()) return toLogin("error=supabase_not_configured");

  // The provider or Supabase can come back with an error instead of a code
  // (cancelled, account not allowed, provider misconfigured).
  const providerError = searchParams.get("error_description") ?? searchParams.get("error");
  if (providerError) {
    console.error("[auth/callback] provider error:", providerError);
    return toLogin(`error=oauth&message=${encodeURIComponent(friendlyAuthError(providerError))}`);
  }

  const code = searchParams.get("code");
  if (!code) return toLogin("error=auth_callback");

  const supabase = await createSupabaseRouteHandlerClient();
  const { data: sessionData, error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    console.error("[auth/callback]", error.message);
    return toLogin("error=auth_callback");
  }

  if (sessionData.user) {
    try {
      const service = await createServiceClient();
      await ensureUserProfile(service, sessionData.user);
    } catch (profileErr) {
      console.error("[auth/callback] profile", profileErr);
    }
  }

  return NextResponse.redirect(new URL(next, origin));
}
