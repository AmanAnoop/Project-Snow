import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { endpoint, keys } = await request.json();
  if (!endpoint || !keys?.p256dh || !keys?.auth) {
    return NextResponse.json({ error: "Invalid subscription" }, { status: 400 });
  }

  // One device, one person: this moves the device to whoever is signed in, and
  // away from anyone who had it before, in one step (migration 290).
  const { error } = await supabase.rpc("claim_push_device", {
    p_endpoint: endpoint,
    p_p256dh: keys.p256dh,
    p_auth: keys.auth,
    p_user_agent: request.headers.get("user-agent"),
  });
  if (error) return dbError(error, { where: "push.claim", fallback: "That could not be saved. Try again." });
  return NextResponse.json({ success: true });
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // One device, or every device this person has alerts on.
  const { endpoint } = await request.json();
  const mine = supabase.from("push_subscriptions").delete().eq("user_id", user.id);
  const { error } = await (endpoint ? mine.eq("endpoint", endpoint) : mine);
  if (error) return dbError(error, { where: "push.remove", fallback: "Alerts couldn't be turned off. Try again." });
  return NextResponse.json({ success: true });
}
