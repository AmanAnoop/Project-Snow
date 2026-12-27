import { NextResponse } from "next/server";
import { z } from "zod";
import { hasAnyPermission } from "@/app/api/events/permission-check";
import { orgRoute, uuid } from "@/lib/api/org-route";
import type { SupabaseClient } from "@supabase/supabase-js";

async function ownProfile(supabase: SupabaseClient, orgId: string, userId: string): Promise<string | null> {
  const { data, error } = await supabase.from("member_profiles").select("id").eq("org_id", orgId).eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data ? String(data.id) : null;
}

/** My own choice, and for people who review photos everyone who asked not to be posted. */
export const GET = orgRoute({ query: z.object({ org_id: uuid }) }, async ({ supabase, user, orgId }) => {
  const [me, canManage, { data, error }] = await Promise.all([
    ownProfile(supabase, orgId, user.id),
    hasAnyPermission(supabase, orgId, ["approve_photos", "manage_events"]),
    supabase.from("photo_choices").select("member_id, chosen_by_member, member_profiles(full_name)").eq("org_id", orgId).eq("do_not_post", true).limit(1000),
  ]);
  if (error) throw error;
  const people = (data ?? []).map((row) => ({
    memberId: String(row.member_id),
    name: ([row.member_profiles].flat()[0] as { full_name?: string } | undefined)?.full_name ?? "Member",
    byThemselves: row.chosen_by_member === true,
  }));
  return NextResponse.json({
    mine: people.some((p) => p.memberId === me),
    canManage: canManage === true,
    people: canManage === true ? people.sort((a, b) => a.name.localeCompare(b.name)) : [],
  });
});

/** Saves a choice: my own, or someone else's when I review photos. The database checks which. */
export const POST = orgRoute(
  { body: z.object({ orgId: uuid, memberId: uuid.optional(), doNotPost: z.boolean() }) },
  async ({ supabase, user, orgId, body }) => {
    const memberId = body.memberId ?? await ownProfile(supabase, orgId, user.id);
    if (!memberId) return NextResponse.json({ error: "You don't have a member profile in this chapter yet. Ask an officer to add you." }, { status: 404 });
    const { data, error } = await supabase.rpc("set_photo_choice", { p_org_id: orgId, p_member_id: memberId, p_do_not_post: body.doNotPost });
    if (error) throw error;
    return NextResponse.json({ doNotPost: body.doNotPost, photosHeldBack: Number(data ?? 0) });
  },
);
