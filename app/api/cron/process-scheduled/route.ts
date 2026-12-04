import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { createClient } from "@supabase/supabase-js";
import { processDueScheduledMessages } from "@/lib/scheduled-comms";

function getServiceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase service credentials missing");
  return createClient(url, key);
}

export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getServiceClient();
  const result = await processDueScheduledMessages(supabase, { respectQuietHours: true });
  const now = new Date().toISOString();

  // Housekeeping: end support ("view as chapter") sessions that have expired.
  const { data: endedSessions } = await supabase.rpc("end_impersonation_sessions");

  return NextResponse.json({ ...result, endedSupportSessions: endedSessions ?? 0, at: now });
}
