import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { activeOrgCookieHeader } from "@/lib/active-org-cookie";
import { homePathForOrgType } from "@/lib/resolve-home";

const ERRORS: Record<string, { status: number; message: string }> = {
  join_link_invalid: { status: 404, message: "This code does not work. Ask an officer for the current one." },
  join_link_off: { status: 410, message: "Joining is closed for this code. Ask an officer to turn it back on." },
  join_link_expired: { status: 410, message: "This code has expired. Ask an officer to show a new one." },
  membership_removed: { status: 403, message: "You were removed from this chapter. Ask an officer to add you back." },
};

/** Join through a join night link (join_org_by_link, migration 213). */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  const body = await request.json().catch(() => null) as { token?: string } | null;
  const token = String(body?.token ?? "").trim();
  if (!token) return NextResponse.json({ error: "This code does not work." }, { status: 400 });

  const { data, error } = await supabase.rpc("join_org_by_link", { p_token: token });
  if (error) {
    const known = Object.entries(ERRORS).find(([key]) => error.message.includes(key));
    if (!known) console.error("[join night] failed", error.message);
    const { status, message } = known?.[1] ?? { status: 500, message: "Could not join right now. Try again." };
    return NextResponse.json({ error: message }, { status });
  }

  const result = data as { org_id: string; org_type?: string; outcome: "joined" | "already_member" | "pending" };
  const res = NextResponse.json({ outcome: result.outcome, redirectTo: homePathForOrgType(result.org_type) });
  if (result.outcome !== "pending") res.headers.set("Set-Cookie", activeOrgCookieHeader(result.org_id));
  return res;
}
