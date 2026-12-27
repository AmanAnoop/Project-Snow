import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import type { SupabaseClient } from "@supabase/supabase-js";

const chapterOf = async (supabase: SupabaseClient, photoId: string) =>
  (await supabase.from("photos").select("org_id").eq("id", photoId).maybeSingle()).data?.org_id;

/** Who is in one photo. The database shows it to whoever can see the photo. */
export const GET = orgRoute(
  { query: z.object({ photo_id: uuid }), resolveOrgId: ({ supabase, query }) => chapterOf(supabase, query.photo_id) },
  async ({ supabase, query }) => {
    const { data, error } = await supabase.from("photo_people").select("member_id, member_profiles(full_name)").eq("photo_id", query.photo_id).limit(200);
    if (error) throw error;
    const people = (data ?? []).map((row) => {
      const profile = [row.member_profiles].flat()[0] as { full_name?: string } | undefined;
      return { memberId: String(row.member_id), name: profile?.full_name ?? "Member" };
    });
    return NextResponse.json(people.sort((a, b) => a.name.localeCompare(b.name)));
  },
);

/** Says someone is, or isn't, in a photo. The database checks who may say so and answers with the photo's status. */
export const PUT = orgRoute(
  { body: z.object({ photoId: uuid, memberId: uuid, inPhoto: z.boolean() }), resolveOrgId: ({ supabase, body }) => chapterOf(supabase, body.photoId) },
  async ({ supabase, body }) => {
    const { data, error } = await supabase.rpc("set_photo_person", { p_photo_id: body.photoId, p_member_id: body.memberId, p_in_photo: body.inPhoto });
    if (error) throw error;
    return NextResponse.json({ status: data });
  },
);
