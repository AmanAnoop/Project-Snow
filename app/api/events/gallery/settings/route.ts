import { NextResponse } from "next/server";
import { requireAnyPermission } from "@/app/api/events/permission-check";
import { createClient } from "@/lib/supabase/server";

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, eventId, requireUploadApproval } = await request.json();
  if (!orgId || !eventId) {
    return NextResponse.json({ error: "orgId and eventId required" }, { status: 400 });
  }

  const denied = await requireAnyPermission(supabase, orgId, ["manage_events"]);
  if (denied) return denied;

  const { data, error } = await supabase
    .from("photo_albums")
    .update({ require_upload_approval: Boolean(requireUploadApproval) })
    .eq("org_id", orgId)
    .eq("event_id", eventId)
    .select("id, require_upload_approval")
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Album not found" }, { status: 404 });

  return NextResponse.json(data);
}
