import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { todayInZone } from "@/lib/datetime";

/**
 * Housing for an org: rooms, current and upcoming assignments (anyone who
 * hasn't moved out before today, in the chapter's time zone), maintenance
 * requests (RLS: members get their own, officers all), contacts, and which
 * member record is the viewer's.
 */
export const GET = orgRoute(
  { query: z.object({ org_id: uuid }) },
  async ({ supabase, user, orgId }) => {
    const timeZone = await loadOrgTimeZone(supabase, orgId);
    const today = todayInZone(timeZone);

    const { data: roomData, error: roomError } = await supabase
      .from("housing_rooms")
      .select("*")
      .eq("org_id", orgId)
      .order("room_number");
    if (roomError) return NextResponse.json({ error: "Couldn't load rooms" }, { status: 500 });

    const roomIds = (roomData ?? []).map((r) => r.id);
    const [assignRes, maintRes, contactsRes, meRes] = await Promise.all([
      roomIds.length
        ? supabase
            .from("housing_assignments")
            .select("*, member_profiles(full_name, user_id)")
            .in("room_id", roomIds)
            .or(`move_out.is.null,move_out.gte.${today}`)
            .order("move_in", { ascending: true, nullsFirst: true })
        : Promise.resolve({ data: [] }),
      supabase
        .from("maintenance_requests")
        .select("*, maintenance_photos(request_id)")
        .eq("org_id", orgId)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("housing_contacts")
        .select("*")
        .eq("org_id", orgId)
        .order("category")
        .order("name"),
      supabase
        .from("member_profiles")
        .select("id")
        .eq("org_id", orgId)
        .eq("user_id", user.id)
        .maybeSingle(),
    ]);

    return NextResponse.json({
      today,
      rooms: roomData ?? [],
      assignments: assignRes.data ?? [],
      maintenance: maintRes.data ?? [],
      contacts: contactsRes.data ?? [],
      myMemberId: meRes.data?.id ?? null,
    });
  },
);
