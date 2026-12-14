import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { createNotification } from "@/lib/notifications";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { todayInZone } from "@/lib/datetime";
import { isRolePositionKey, POSITION_ADMIN_ROLES } from "@/lib/positions";

const ROLE_BACKED =
  "This position follows the member's role. Change the role on the Members tab instead.";

/**
 * Give a position to a member. By default the current holder steps down
 * (their seat ends today); open tasks assigned to the position move to the
 * new holder in the database (migration 085).
 */
export const POST = orgRoute(
  {
    body: z.object({ orgId: uuid, positionId: uuid, memberId: uuid, replace: z.boolean().optional() }),
    roles: POSITION_ADMIN_ROLES,
  },
  async ({ supabase, orgId, user, body }) => {
    const { data: position } = await supabase
      .from("org_positions")
      .select("id, key, title")
      .eq("id", body.positionId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!position) return jsonError("Position not found", 404);
    if (isRolePositionKey(String(position.key))) return jsonError(ROLE_BACKED, 409);

    const { data: member } = await supabase
      .from("member_profiles")
      .select("id, user_id, full_name")
      .eq("id", body.memberId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!member) return jsonError("Member not found", 404);
    if (!member.user_id) return jsonError(`${member.full_name} hasn't joined TouseOS yet, so they can't hold a position`, 409);

    const { data: membership } = await supabase
      .from("org_members")
      .select("status")
      .eq("org_id", orgId)
      .eq("user_id", member.user_id)
      .maybeSingle();
    if (!membership || ["removed", "pending_invite", "inactive", "suspended", "alumni"].includes(String(membership.status))) {
      return jsonError(`${member.full_name} isn't an active member`, 409);
    }

    const today = todayInZone(await loadOrgTimeZone(supabase, orgId));
    const { data: holders } = await supabase
      .from("org_position_holders")
      .select("id, user_id, starts_on, ends_on")
      .eq("position_id", position.id);
    const current = (holders ?? []).filter(
      (h) => (!h.ends_on || String(h.ends_on) > today) && (!h.starts_on || String(h.starts_on) <= today),
    );
    if (current.some((h) => h.user_id === member.user_id)) {
      return jsonError(`${member.full_name} already holds ${position.title}`, 409);
    }

    // Seat the new holder, then end the old term; once the old holder no
    // longer holds the seat, the database moves their open position tasks.
    const { error: insertErr } = await supabase.from("org_position_holders").insert({
      org_id: orgId,
      position_id: position.id,
      user_id: member.user_id,
      member_id: member.id,
      starts_on: today,
    });
    if (insertErr) return jsonError("Couldn't assign the position", 500);

    if (body.replace !== false && current.length > 0) {
      const { error: endErr } = await supabase
        .from("org_position_holders")
        .update({ ends_on: today })
        .in("id", current.map((h) => h.id));
      if (endErr) return jsonError("Assigned, but couldn't end the previous holder's term", 500);
    }

    if (member.user_id !== user.id) {
      await createNotification(supabase, {
        userId: String(member.user_id),
        orgId,
        type: "general",
        title: `You're now ${position.title}`,
        body: "Tasks assigned to this position will come to you.",
        link: "/tasks",
      });
    }
    return NextResponse.json({ ok: true }, { status: 201 });
  },
);

/** End someone's term in a position today. */
export const DELETE = orgRoute(
  { body: z.object({ orgId: uuid, holderId: uuid }), roles: POSITION_ADMIN_ROLES },
  async ({ supabase, orgId, body }) => {
    const { data: holder } = await supabase
      .from("org_position_holders")
      .select("id, starts_on, ends_on, org_positions(key)")
      .eq("id", body.holderId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!holder) return jsonError("Holder not found", 404);
    const pos = holder.org_positions as { key?: string } | { key?: string }[] | null;
    const key = Array.isArray(pos) ? pos[0]?.key : pos?.key;
    if (isRolePositionKey(key)) return jsonError(ROLE_BACKED, 409);

    const today = todayInZone(await loadOrgTimeZone(supabase, orgId));
    if (holder.ends_on && String(holder.ends_on) <= today) return NextResponse.json({ ok: true });
    const startsOn = holder.starts_on ? String(holder.starts_on) : today;
    const { error } = await supabase
      .from("org_position_holders")
      .update({ ends_on: startsOn > today ? startsOn : today })
      .eq("id", holder.id);
    if (error) return jsonError("Couldn't end the term", 500);
    return NextResponse.json({ ok: true });
  },
);
