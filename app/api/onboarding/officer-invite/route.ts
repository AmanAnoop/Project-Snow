import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { activeOrgCookieHeader } from "@/lib/active-org-cookie";
import { homePathForOrgType } from "@/lib/resolve-home";

const ERRORS: Record<string, { status: number; message: string }> = {
  invite_invalid: { status: 404, message: "This invite does not work. Ask the president to send a new one." },
  invite_used: { status: 410, message: "This invite was already used. Each officer invite works once." },
  invite_revoked: { status: 410, message: "This invite was taken back. Ask the president if you should still have this seat." },
  invite_expired: { status: 410, message: "This invite has expired. Ask the president to send a new one." },
  invite_wrong_account: { status: 403, message: "This invite was sent to a different email. Sign in with that email, or ask the president to invite this one." },
  membership_removed: { status: 403, message: "You were removed from this chapter. Ask an officer to add you back." },
  seat_not_found: { status: 404, message: "This seat no longer exists. Ask the president." },
  invite_not_eligible: { status: 403, message: "Your membership is not active, so you cannot take a seat yet. Ask an officer to update it." },
};

/** Accept an officer invite (accept_officer_invite, migration 214). */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  const body = await request.json().catch(() => null) as { token?: string } | null;
  const token = String(body?.token ?? "").trim();
  if (!token) return NextResponse.json({ error: "This invite does not work." }, { status: 400 });

  const { data, error } = await supabase.rpc("accept_officer_invite", { p_token: token });
  if (error) {
    const known = Object.entries(ERRORS).find(([key]) => error.message.includes(key));
    if (!known) console.error("[officer invite] failed", error.message);
    const { status, message } = known?.[1] ?? { status: 500, message: "Could not accept the invite right now. Try again." };
    return NextResponse.json({ error: message }, { status });
  }

  const result = data as { org_id: string; org_type?: string };
  const res = NextResponse.json({ outcome: "joined", redirectTo: homePathForOrgType(result.org_type) });
  res.headers.set("Set-Cookie", activeOrgCookieHeader(result.org_id));
  return res;
}
