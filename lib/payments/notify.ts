import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { logError } from "@/lib/api/errors";
import { createNotification } from "@/lib/notifications";

type Message = { type: string; title: string; body: string; link?: string };

/** Never throws: the money is already recorded, and a missed note must not undo or repeat that. */
export async function tell(service: SupabaseClient, orgId: string, userIds: string[], message: Message): Promise<void> {
  for (const userId of userIds) {
    try {
      const { error } = await createNotification(service, { ...message, userId, orgId, link: message.link ?? "/payments" });
      if (error) logError("payments.notify", error);
    } catch (err) {
      logError("payments.notify", err);
    }
  }
}

/** The treasurer, or the president and owner when nobody holds that seat. */
export async function tellTreasurer(service: SupabaseClient, orgId: string, message: Message): Promise<void> {
  const { data, error } = await service.from("org_members").select("user_id, role").eq("org_id", orgId)
    .in("role", ["treasurer", "president", "owner"]).not("status", "in", "(removed,pending_invite,suspended)");
  if (error) return logError("payments.notify", error);
  const people = data ?? [];
  const treasurers = people.filter((m) => m.role === "treasurer");
  await tell(service, orgId, (treasurers.length ? treasurers : people).map((m) => String(m.user_id)), message);
}

export async function memberUserId(service: SupabaseClient, memberId: unknown): Promise<string[]> {
  if (!memberId) return [];
  const { data } = await service.from("member_profiles").select("user_id").eq("id", memberId).maybeSingle();
  return data?.user_id ? [String(data.user_id)] : [];
}
