import { NextResponse, type NextRequest } from "next/server";
import {
  updateSupabaseSession,
  withSessionCookies,
} from "@/lib/supabase/middleware";
import { isModulePathAllowedForUser } from "@/lib/module-access";

function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/signup") ||
    pathname.startsWith("/forgot-password") ||
    pathname.startsWith("/reset-password") ||
    pathname.startsWith("/auth/") ||
    pathname.startsWith("/api/auth/") ||
    pathname.startsWith("/api/ready") ||
    pathname.startsWith("/api/cron") ||
    pathname.startsWith("/api/stripe/webhook") ||
    pathname.startsWith("/api/webhooks/") ||
    pathname.startsWith("/api/plaid/webhook") ||
    pathname.startsWith("/api/twilio") ||
    pathname.startsWith("/terms") ||
    pathname.startsWith("/privacy") ||
    pathname.startsWith("/p/") ||
    pathname.startsWith("/pay/") ||
    pathname.startsWith("/join/") ||
    pathname.startsWith("/donate/") ||
    pathname.startsWith("/f/") ||
    pathname.startsWith("/pnm-event/") ||
    pathname.startsWith("/api/forms/share") ||
    pathname.startsWith("/api/payments/parent") ||
    pathname.startsWith("/api/philanthropy/checkout") ||
    pathname.startsWith("/api/join/interest") ||
    pathname.startsWith("/api/forms/responses/public") ||
    pathname.startsWith("/api/events/pnm-invite") ||
    pathname.startsWith("/api/events/pnm-rsvp") ||
    // Guests reply by link without an account (#227). The route checks the
    // fast_events switch and the event's own setting itself.
    pathname.startsWith("/api/events/guest-reply") ||
    pathname.startsWith("/onboarding") ||
    pathname.startsWith("/design-lab") ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.startsWith("/manifest") ||
    // The service worker and its offline page hold nothing private, and a
    // browser refuses a service worker that redirects, so signed-out phones
    // must reach them to get updates.
    pathname === "/sw.js" ||
    pathname === "/offline.html"
  );
}

/** The Supabase session decides who is signed in. */
export default async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const { response: supabaseResponse, latestCookies, user } =
    await updateSupabaseSession(request);

  const isAuthRoute =
    pathname.startsWith("/login") ||
    pathname.startsWith("/signup") ||
    pathname.startsWith("/forgot-password");

  if (isAuthRoute && user) {
    const next = request.nextUrl.searchParams.get("next");
    const dest = next && next.startsWith("/") ? next : "/home";
    const redirect = NextResponse.redirect(new URL(dest, request.url));
    return withSessionCookies(redirect, latestCookies);
  }

  if (!isPublicPath(pathname) && !user && pathname.startsWith("/api/")) {
    // A fetch() cannot follow a redirect to a sign-in page; it would get
    // HTML back and fail in confusing ways. Say what happened instead.
    const denied = NextResponse.json({ error: "Your session has ended. Sign in again." }, { status: 401 });
    return withSessionCookies(denied, latestCookies);
  }

  if (!isPublicPath(pathname) && !user) {
    const redirectUrl = new URL("/onboarding", request.url);
    redirectUrl.searchParams.set("next", pathname);
    const redirect = NextResponse.redirect(redirectUrl);
    return withSessionCookies(redirect, latestCookies);
  }

  // Modules that are switched off (platform-wide or for this user's
  // organizations) are refused here, for pages and API routes alike.
  if (user && !(await isModulePathAllowedForUser(pathname, user.id))) {
    const blocked = pathname.startsWith("/api/")
      ? NextResponse.json({ error: "This feature is not enabled for your organization" }, { status: 403 })
      : NextResponse.redirect(new URL("/home", request.url));
    return withSessionCookies(blocked, latestCookies);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
