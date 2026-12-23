import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Approve or decline someone who joined without a roster match: { requestId, approve, memberId? }. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = await request.json().catch(() => null) as { requestId?: string; approve?: boolean; memberId?: string | null } | null;
  if (!body?.requestId || typeof body.approve !== "boolean") {
    return NextResponse.json({ error: "Choose approve or decline." }, { status: 400 });
  }

  const { data, error } = await supabase.rpc("decide_join_request", {
    p_request_id: body.requestId,
    p_approve: body.approve,
    p_member_id: body.memberId || null,
  });
  if (error) {
    const message = error.message.includes("request_already_decided")
      ? "Another officer already handled this person."
      : error.message.includes("roster_entry_taken")
        ? "That roster entry was just claimed by someone else. Pick another or add them as new."
        : error.message.includes("membership_removed")
          ? "This person was removed from the chapter. Add them back from the roster first."
          : error.code === "42501"
            ? "Only officers who manage the roster can approve people."
            : "Could not save that. Try again.";
    if (!/request_already_decided|roster_entry_taken|membership_removed/.test(error.message) && error.code !== "42501") {
      console.error("[join requests] failed", error.message);
    }
    return NextResponse.json({ error: message }, { status: error.code === "42501" ? 403 : 409 });
  }
  return NextResponse.json(data);
}
