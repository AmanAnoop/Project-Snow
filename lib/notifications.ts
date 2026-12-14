import type { SupabaseClient } from "@supabase/supabase-js";
import { dispatchPushForNotification } from "@/lib/push-notifications";
import { createServiceClient } from "@/lib/supabase/server";

interface CreateNotificationParams {
  userId: string;
  orgId?: string;
  type: string;
  title: string;
  body?: string;
  link?: string;
  sendPush?: boolean;
}

/**
 * Creates an in-app notification for another user.
 *
 * Row-level security only lets a user insert notifications for themselves, so
 * a notification for someone else (a chat reply, a photo approval) was
 * silently rejected. Callers have already authorised the action, so the row
 * is written with the service client. When an org is given, the recipient
 * must be an active member of it.
 */
export async function createNotification(
  _supabase: SupabaseClient,
  params: CreateNotificationParams,
) {
  const service = await createServiceClient();

  if (params.orgId) {
    const { data: recipient } = await service
      .from("org_members")
      .select("id")
      .eq("org_id", params.orgId)
      .eq("user_id", params.userId)
      .not("status", "in", "(removed,pending_invite)")
      .maybeSingle();
    if (!recipient) return { error: { message: "Recipient is not a member of this organization" } };
  }

  const { error } = await service.from("notifications").insert({
    user_id: params.userId,
    org_id: params.orgId ?? null,
    type: params.type,
    title: params.title,
    body: params.body ?? null,
    // Only in-app paths are stored; anything else is dropped.
    link: params.link && params.link.startsWith("/") && !params.link.startsWith("//") ? params.link : null,
  });

  if (!error && params.sendPush !== false) {
    await dispatchPushForNotification(service, {
      userId: params.userId,
      title: params.title,
      body: params.body,
      link: params.link,
      type: params.type,
    });
  }

  return { error };
}

export async function notifyOrgOfficers(
  supabase: SupabaseClient,
  orgId: string,
  params: Omit<CreateNotificationParams, "userId" | "orgId">,
) {
  const { data: officers } = await supabase
    .from("org_members")
    .select("user_id")
    .eq("org_id", orgId)
    .in("role", [
      "owner", "president", "vice_president", "treasurer", "secretary",
      "social_chair", "recruitment_chair", "risk_manager", "captain", "coach",
    ]);

  for (const o of officers ?? []) {
    await createNotification(supabase, {
      ...params,
      userId: o.user_id,
      orgId,
    });
  }
}
