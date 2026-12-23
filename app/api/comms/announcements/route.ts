import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { can, type RoleName } from "@/lib/permissions";
import { isTwilioConfigured } from "@/lib/integrations";
import { parseMessageAudience } from "@/lib/email";
import { OFFICER_ROLES } from "@/lib/notifications";
import { processDueScheduledMessages, queueChapterMessage } from "@/lib/scheduled-comms";

/** Room for the first batch of a send; the scheduled job does the rest. */
export const maxDuration = 60;


export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  const eventId = searchParams.get("event_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  let query = supabase
    .from("announcements")
    .select("*")
    .eq("org_id", orgId);

  if (eventId) {
    query = query.eq("event_id", eventId);
  } else {
    query = query.is("event_id", null);
  }

  const { data, error } = await query
    .order("pinned", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) return NextResponse.json({ error: "Announcements could not be loaded. Try again." }, { status: 500 });
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, title, body, audience, pinned, sendSms, eventId } = await request.json();
  if (!orgId || !title || !body) {
    return NextResponse.json({ error: "orgId, title, and body required" }, { status: 400 });
  }

  const { data: membership } = await supabase
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .neq("status", "removed")
    .maybeSingle();

  const role = String(membership?.role ?? "general_member") as RoleName;
  const isOfficer = OFFICER_ROLES.includes(role) || can(role, "send_mass_texts");
  if (!isOfficer) {
    return NextResponse.json({ error: "Officer access required" }, { status: 403 });
  }

  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).single();

  const audienceList = Array.isArray(audience) ? audience : [audience ?? "all"];

  const { data, error } = await supabase
    .from("announcements")
    .insert({
      org_id: orgId,
      author_id: user.id,
      author_name: profile?.full_name ?? "Officer",
      title,
      body,
      audience: audienceList,
      pinned: Boolean(pinned),
      event_id: eventId ?? null,
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: "That could not be saved. Try again." }, { status: 500 });

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "announcement_posted",
    resource_type: "announcements",
    resource_id: data.id,
    metadata: { title, audience: audienceList },
  });

  // A text copy goes through the same queue as any chapter text: the
  // database checks permission, and a text to the whole chapter waits for a
  // second officer.
  let smsNotice: string | null = null;
  if (sendSms) {
    if (!isTwilioConfigured()) {
      smsNotice = "Texting is not set up yet, so no text was sent.";
    } else {
      const smsBody = `${String(title).trim()}\n\n${String(body).trim()}`.slice(0, 1000);
      const queued = await queueChapterMessage(supabase, {
        orgId,
        channel: "sms",
        body: smsBody,
        audience: parseMessageAudience(audienceList[0] === "all" ? "active" : audienceList[0]),
      });
      if (!queued.ok) smsNotice = queued.error;
      else if (queued.status === "pending_approval") smsNotice = "The text copy is waiting for a second officer to approve it.";
      else {
        const service = await createServiceClient();
        await processDueScheduledMessages(service, { onlyId: queued.id, respectQuietHours: true, timeBudgetMs: 15_000 });
        smsNotice = "The text copy is going out. Delivery results show under Sent messages.";
      }
    }
  }

  return NextResponse.json({ ...data, smsNotice }, { status: 201 });
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const orgId = searchParams.get("org_id");
  if (!id || !orgId) {
    return NextResponse.json({ error: "id and org_id required" }, { status: 400 });
  }

  const { data: membership } = await supabase
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .neq("status", "removed")
    .maybeSingle();

  const role = String(membership?.role ?? "general_member") as RoleName;
  const isOfficer = OFFICER_ROLES.includes(role) || can(role, "send_mass_texts");
  if (!isOfficer) {
    return NextResponse.json({ error: "Officer access required" }, { status: 403 });
  }

  const { error } = await supabase
    .from("announcements")
    .delete()
    .eq("id", id)
    .eq("org_id", orgId);

  if (error) return NextResponse.json({ error: "That could not be saved. Try again." }, { status: 500 });

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "announcement_deleted",
    resource_type: "announcements",
    resource_id: id,
  });

  return NextResponse.json({ ok: true });
}
