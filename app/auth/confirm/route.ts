import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { requestOrigin, safeNextPath } from "@/lib/auth-providers";
import { ensureUserProfile } from "@/lib/ensure-user-profile";
import { isSupabaseConfigured } from "@/lib/supabase/public-config";
import { createSupabaseRouteHandlerClient } from "@/lib/supabase/route-handler";
import { createServiceClient } from "@/lib/supabase/server";

const TYPES = new Set<EmailOtpType>(["signup", "email", "recovery", "invite", "magiclink", "email_change"]);

/**
 * Email links (confirm sign-up, reset password, change email).
 *
 * The link carries a token hash that is checked here, so it works on any
 * device. The older `/auth/callback?code=` form only works in the browser
 * that started the sign-up, and fails when the email is opened on a phone.
 * The Supabase email templates must point here; see PILOT-CHECKLIST.md.
 */
export async function GET(request: NextRequest) {
  const origin = requestOrigin(request);
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const fallback = type === "recovery" ? "/reset-password" : "/home";
  const next = safeNextPath(searchParams.get("next"), fallback);
  const toLogin = (query: string) => NextResponse.redirect(new URL(`/login?${query}`, origin));

  if (!isSupabaseConfigured()) return toLogin("error=supabase_not_configured");
  if (!tokenHash || !type || !TYPES.has(type)) return toLogin("error=auth_callback");

  const supabase = await createSupabaseRouteHandlerClient();
  const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });

  if (error) {
    console.error("[auth/confirm]", error.message);
    return toLogin("error=auth_callback");
  }

  if (data.user) {
    try {
      const service = await createServiceClient();
      await ensureUserProfile(service, data.user);
    } catch (profileErr) {
      console.error("[auth/confirm] profile", profileErr);
    }
  }

  return NextResponse.redirect(new URL(next, origin));
}
