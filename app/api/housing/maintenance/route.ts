import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { createNotification } from "@/lib/notifications";
import { canMoveMaintenance, isActiveOn, isSafePhotoUrl, MAINTENANCE_STATUS_LABEL, repairPhotoPath } from "@/lib/housing-charges";
import { canManageHousing, canUpdateMaintenance } from "@/lib/housing-access";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { todayInZone } from "@/lib/datetime";

/** A member files a request for their room (or the common areas). */
export const POST = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      description: z.string().trim().min(3, "Describe the problem").max(4000),
      roomId: uuid.nullish(),
      priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
      photoUrl: z.string().trim().max(2000).nullish(),
      /** The path the photo upload route returned. */
      photoPath: z.string().trim().max(200).nullish(),
    }),
  },
  async ({ supabase, user, orgId, role, body }) => {
    const photoUrl = body.photoUrl?.trim() || null;
    if (!isSafePhotoUrl(photoUrl)) return jsonError("The photo link must start with https://", 400);
    const photoPath = body.photoPath ? repairPhotoPath(orgId, body.photoPath) : null;
    if (body.photoPath) {
      if (photoUrl) return jsonError("Add a photo or a link, not both.", 400);
      if (!photoPath) return jsonError("That photo didn't upload. Add it again.", 400);
    }

    // Members file for a room they live in (or the common areas); officers for any room.
    if (body.roomId && !canUpdateMaintenance(role)) {
      const today = todayInZone(await loadOrgTimeZone(supabase, orgId));
      const { data: stays } = await supabase
        .from("housing_assignments")
        .select("move_in, move_out, member_profiles!inner(user_id)")
        .eq("room_id", body.roomId)
        .eq("member_profiles.user_id", user.id);
      if (!(stays ?? []).some((s) => isActiveOn(s, today))) {
        return jsonError("You can only file a request for your own room or the common areas.", 403);
      }
    }

    const { data, error } = await supabase
      .from("maintenance_requests")
      .insert({
        org_id: orgId,
        room_id: body.roomId || null,
        submitted_by: user.id,
        description: body.description,
        priority: body.priority ?? "medium",
        photo_url: photoUrl,
        status: "open",
      })
      .select()
      .single();
    if (error) return jsonError(error.code === "23514" ? error.message : "Couldn't file the request", error.code === "23514" ? 400 : 500);

    // The uploaded photo's path, kept apart from the request (migration 281).
    let photoAttached: boolean | undefined;
    if (photoPath) {
      const { error: photoError } = await supabase
        .from("maintenance_photos")
        .insert({ request_id: data.id, org_id: orgId, path: photoPath });
      photoAttached = !photoError;
      if (photoError) console.error("[maintenance] photo not attached", photoError.code);
    }

    // Tell the people who run the house.
    const { data: managers } = await supabase
      .from("org_members")
      .select("user_id, role")
      .eq("org_id", orgId)
      .not("status", "in", "(removed,pending_invite)");
    for (const m of managers ?? []) {
      const uid = String(m.user_id ?? "");
      if (!uid || uid === user.id || !canManageHousing(String(m.role))) continue;
      await createNotification(supabase, {
        userId: uid,
        orgId,
        type: "maintenance_request",
        title: body.priority === "urgent" ? "Urgent maintenance request" : "New maintenance request",
        body: body.description.slice(0, 120),
        link: "/housing",
      });
    }

    return NextResponse.json({ ...data, ...(photoAttached === undefined ? {} : { photoAttached }) }, { status: 201 });
  },
);

/** Officers move a request: open → in progress → done (stored as resolved). */
export const PATCH = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      id: uuid,
      status: z.enum(["open", "in_progress", "resolved"]).optional(),
      priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
      officerNote: z.string().trim().max(2000).nullish(),
    }),
  },
  async ({ supabase, orgId, role, body }) => {
    if (!canUpdateMaintenance(role)) return jsonError("Only officers can update maintenance requests.", 403);
    const { data: row } = await supabase
      .from("maintenance_requests")
      .select("id, org_id, status, submitted_by, description")
      .eq("id", body.id)
      .maybeSingle();
    if (!row || row.org_id !== orgId) return jsonError("Request not found", 404);

    const updates: Record<string, unknown> = {};
    if (body.status && body.status !== row.status) {
      if (!canMoveMaintenance(String(row.status), body.status)) {
        return jsonError(`A request that is ${MAINTENANCE_STATUS_LABEL[String(row.status)] ?? row.status} can't move to ${MAINTENANCE_STATUS_LABEL[body.status]}.`, 409);
      }
      updates.status = body.status;
    }
    if (body.priority) updates.priority = body.priority;
    if (body.officerNote !== undefined) updates.officer_note = body.officerNote || null;
    if (Object.keys(updates).length === 0) return jsonError("Nothing to update", 400);

    const { data, error } = await supabase.from("maintenance_requests").update(updates).eq("id", body.id).select().single();
    if (error) return jsonError("Couldn't update the request", 500);

    if (updates.status && row.submitted_by) {
      await createNotification(supabase, {
        userId: String(row.submitted_by),
        orgId,
        type: "maintenance_request",
        title: `Maintenance request: ${MAINTENANCE_STATUS_LABEL[String(updates.status)]}`,
        body: String(row.description).slice(0, 120),
        link: "/housing",
      });
    }
    return NextResponse.json(data);
  },
);
