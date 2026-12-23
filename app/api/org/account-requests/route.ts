import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Owner view of account deletion and data copy requests (migration 216). */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "Choose a chapter." }, { status: 400 });
  const { data: owner } = await supabase.rpc("is_org_owner", { p_org_id: orgId });
  if (owner !== true) return NextResponse.json({ error: "Only an owner handles these requests." }, { status: 403 });

  const { data, error } = await supabase
    .from("account_requests")
    .select("id, kind, status, details, requester_name, requester_email, owner_note, created_at, handled_at")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) {
    console.error("[account requests] owner read failed", error.message);
    return NextResponse.json({ error: "Could not load requests." }, { status: 500 });
  }
  return NextResponse.json({ requests: data });
}

/** { requestId, status: "done" | "declined", note? } */
export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = await request.json().catch(() => null) as { requestId?: string; status?: string; note?: string } | null;
  if (!body?.requestId || !["done", "declined"].includes(String(body.status))) {
    return NextResponse.json({ error: "Choose done or declined." }, { status: 400 });
  }
  const { error } = await supabase.rpc("handle_account_request", {
    p_request_id: body.requestId,
    p_status: body.status,
    p_note: body.note ?? null,
  });
  if (error) {
    const message = error.message.includes("request_already_handled")
      ? "This request was already handled."
      : error.code === "42501" ? "Only an owner handles these requests." : "Could not save. Try again.";
    if (!error.message.includes("request_already_handled") && error.code !== "42501") console.error("[account requests] handle failed", error.message);
    return NextResponse.json({ error: message }, { status: error.code === "42501" ? 403 : 409 });
  }
  return NextResponse.json({ ok: true });
}
