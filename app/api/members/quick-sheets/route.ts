import { NextResponse } from "next/server";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { getStoredFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * What the "Add a member" and "Message the chapter" quick sheets need (#280).
 * Behind the short_menu switch: with it off this answers 404 and the pages
 * keep their usual forms.
 *
 * An announcement is shown in the app to everyone with an account in the
 * chapter, whatever audience it is tagged with, so the faces and the count
 * are those people: the final number who will see it.
 */

const OFF = "Quick sheets aren't turned on for this chapter.";
const FACES = 8;

export interface QuickSheetAudience {
  /** People with an account who will see the post, not counting the poster. */
  count: number;
  /** A few of them, for faces. Names and pictures only. */
  faces: Array<{ id: string; name: string; avatarUrl: string | null }>;
  /** On the roster but not signed up yet, so they won't see it in the app. */
  notJoined: number;
}

async function hasPermission(supabase: SupabaseClient, orgId: string, permission: string): Promise<boolean | null> {
  const { data, error } = await supabase.rpc("has_permission", { p_org_id: orgId, p_permission: permission });
  if (error) return null;
  return data === true;
}

async function audienceFor(service: SupabaseClient, orgId: string, me: string): Promise<QuickSheetAudience | null> {
  // Counted by the database, so a big chapter isn't cut off at one page of rows.
  const [counted, members, roster] = await Promise.all([
    service
      .from("org_members")
      .select("user_id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .neq("user_id", me)
      .not("status", "in", "(removed,pending_invite)"),
    service
      .from("org_members")
      .select("user_id")
      .eq("org_id", orgId)
      .neq("user_id", me)
      .not("status", "in", "(removed,pending_invite)")
      .limit(FACES),
    service
      .from("member_profiles")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .in("membership_status", ["active", "new_member"])
      .is("user_id", null),
  ]);
  if (counted.error || members.error || roster.error) return null;
  const ids = [...new Set(((members.data ?? []) as Array<{ user_id: string | null }>)
    .map((m) => m.user_id)
    .filter((id): id is string => Boolean(id)))];
  let faces: QuickSheetAudience["faces"] = [];
  if (ids.length > 0) {
    const { data, error } = await service
      .from("profiles")
      .select("id, full_name, preferred_name, avatar_url")
      .in("id", ids);
    if (error) return null;
    faces = ((data ?? []) as Array<{ id: string; full_name: string | null; preferred_name: string | null; avatar_url: string | null }>)
      .map((p) => ({ id: p.id, name: p.preferred_name?.trim() || p.full_name?.trim() || "Member", avatarUrl: p.avatar_url ?? null }));
  }
  return { count: counted.count ?? 0, faces, notJoined: roster.count ?? 0 };
}

export const GET = orgRoute(
  { query: z.object({ org_id: uuid }) },
  async ({ supabase, orgId, user }) => {
    const service = await createServiceClient();
    const { data: org } = await service.from("organizations").select("settings").eq("id", orgId).maybeSingle();
    const flags = await getStoredFeatureFlags(service);
    if (!resolveOrgFeatureFlags(flags, [org?.settings ?? {}]).short_menu) return jsonError(OFF, 404);

    const [canInvite, canPost] = await Promise.all([
      hasPermission(supabase, orgId, "edit_roster"),
      hasPermission(supabase, orgId, "send_announcements"),
    ]);
    if (canInvite === null || canPost === null) return jsonError("Couldn't check your access. Try again.", 503);

    // Only someone who can post sees who will read it.
    let audience: QuickSheetAudience | null = null;
    if (canPost) {
      audience = await audienceFor(service, orgId, user.id);
      if (!audience) return jsonError("Couldn't count who will see it. Try again.", 500);
    }
    return NextResponse.json({ canInvite, canPost, audience });
  },
);
