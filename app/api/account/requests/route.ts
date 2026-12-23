import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Leaving cleanly (migration 216). A member asks for account deletion or a
 * copy of their data; the owners of each of their chapters handle it by hand.
 * Nothing is deleted automatically.
 */
export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { data, error } = await supabase
    .from("account_requests")
    .select("id, org_id, kind, status, owner_note, created_at, handled_at, organizations(name)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("[account requests] read failed", error.message);
    return NextResponse.json({ error: "Could not load your requests." }, { status: 500 });
  }
  return NextResponse.json({ requests: data });
}

/** { kind: "delete_account" | "export_data", details? } */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = await request.json().catch(() => null) as { kind?: string; details?: string } | null;
  if (!body?.kind || !["delete_account", "export_data"].includes(body.kind)) {
    return NextResponse.json({ error: "Choose what you are asking for." }, { status: 400 });
  }
  const { data, error } = await supabase.rpc("request_account_action", {
    p_kind: body.kind,
    p_details: body.details ?? null,
  });
  if (error) {
    console.error("[account requests] create failed", error.message);
    return NextResponse.json({ error: "Could not send your request. Try again." }, { status: 500 });
  }
  const sent = Number(data ?? 0);
  return NextResponse.json({
    sent,
    message: sent > 0
      ? "Sent. The owners of your chapter will handle it. Dues and payment records your chapter must keep stay on file."
      : "You already have an open request of this kind.",
  });
}

/** Take back an open request: ?id= */
export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Choose a request." }, { status: 400 });
  const { data, error } = await supabase.rpc("withdraw_account_request", { p_request_id: id });
  if (error) {
    console.error("[account requests] withdraw failed", error.message);
    return NextResponse.json({ error: "Could not take back the request. Try again." }, { status: 500 });
  }
  if (data !== true) {
    return NextResponse.json({ error: "This request was already handled, so it can no longer be taken back." }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}
