import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { requireEventPermission } from "@/lib/api-org-role";
import { hashPass, inviteToken, inviteUrl } from "@/lib/party/pass";
import { partyEvent } from "@/lib/party/route";
import { createServiceClient } from "@/lib/supabase/server";

const DEFAULT_SETTINGS = { guests_per_member: 1, who_may_bring: "members", closes_at: null, capacity: null, host_inside_first: false } as const;

/** My guests for this event, how many I may bring, and the event's settings. The database shows a member only their own guests. */
export const GET = orgRoute(partyEvent, async ({ supabase, user, params }) => {
  const [guests, settings, keeps] = await Promise.all([
    supabase.from("event_guests").select("id, guest_name, status, host_user_id").eq("event_id", params.eventId).eq("host_user_id", user.id).neq("status", "removed").order("created_at"),
    supabase.from("event_guest_settings").select("guests_per_member, who_may_bring, closes_at, capacity, host_inside_first").eq("event_id", params.eventId).maybeSingle(),
    requireEventPermission(supabase, params.eventId, "manage_guest_lists"),
  ]);
  if (guests.error) throw guests.error;
  if (settings.error) throw settings.error;
  if (keeps?.status === 503) return keeps;
  return NextResponse.json({
    guests: (guests.data ?? []).map((g) => ({ id: g.id, name: g.guest_name, status: g.status })),
    settings: settings.data ?? DEFAULT_SETTINGS,
    keepsList: keeps === null,
  }, { headers: { "Cache-Control": "no-store" } });
});

/** Adds one of my guests. The limit, the closing time and who may bring guests are checked by the database. */
export const POST = orgRoute(
  { ...partyEvent, body: z.object({ id: uuid, name: z.string().trim().min(1, "Type your guest's name.").max(120), phone: z.string().trim().max(40).optional(), email: z.union([z.literal(""), z.string().trim().email("Check the email address.").max(254)]).optional() }) },
  async ({ supabase, user, params, body }) => {
    const { error } = await supabase.from("event_guests").insert({ id: body.id, event_id: params.eventId, guest_name: body.name, guest_phone: body.phone || null, guest_email: body.email || null, host_user_id: user.id });
    if (error?.code === "23505") {
      // The same tap again after a lost answer.
      const { data: made } = await supabase.from("event_guests").select("id").eq("id", body.id).eq("event_id", params.eventId).eq("host_user_id", user.id).maybeSingle();
      if (!made) return jsonError("Reload the page and try again.", 409);
    } else if (error) throw error;
    return NextResponse.json({ id: body.id, name: body.name, status: "invited" }, { status: 201 });
  },
);

/** Takes a guest off my list, or puts back one I just took off. */
export const PATCH = orgRoute({ ...partyEvent, body: z.object({ guestId: uuid, back: z.boolean() }) }, async ({ supabase, body }) => {
  const { error } = await supabase.rpc("guest_remove", { p_guest_id: body.guestId, p_back: body.back });
  if (error) throw error;
  return NextResponse.json({ ok: true });
});

/** The one link I share. Guests type their own names. */
export const PUT = orgRoute(partyEvent, async ({ user, params }) => {
  const { error } = await (await createServiceClient()).from("event_guest_invites")
    .upsert({ event_id: params.eventId, host_user_id: user.id, token_hash: hashPass(inviteToken(params.eventId, user.id)) }, { onConflict: "event_id,host_user_id" });
  if (error) throw error;
  return NextResponse.json({ url: inviteUrl(params.eventId, user.id) }, { headers: { "Cache-Control": "no-store" } });
});
