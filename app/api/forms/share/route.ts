import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { limitPublicRequest } from "@/lib/rate-limit";

/** Public form metadata by share token (no auth). */
export async function GET(request: Request) {
  const limited = limitPublicRequest(request, "form-view", { limit: 30, windowMs: 60_000 });
  if (limited) return limited;
  const token = new URL(request.url).searchParams.get("token");
  if (!token || token.length < 8) return NextResponse.json({ error: "token required" }, { status: 400 });

  // A logged-out visitor has no database access; the share token is the
  // credential, and only the fields needed to render the form are returned.
  const supabase = await createServiceClient();
  const { data: form, error } = await supabase
    .from("forms")
    .select("id, org_id, title, description, type, fields, is_required")
    .eq("share_token", token)
    .single();

  if (error || !form) return NextResponse.json({ error: "Form not found" }, { status: 404 });
  return NextResponse.json({ form });
}
