import "server-only";

import { createServiceClient } from "@/lib/supabase/server";
import { aiDailyLimit } from "@/lib/ai-input";

/** Takes one AI request from today's allowance. False when it is used up. */
export async function reserveAiQuota(userId: string): Promise<boolean> {
  const service = await createServiceClient();
  const { data, error } = await service.rpc("reserve_ai_quota", { p_user_id: userId, p_limit: aiDailyLimit() });
  // PGRST202: the function is not there yet (migration 073 not applied) — behave as before.
  if (error) return error.code === "PGRST202";
  return data === true;
}

export const AI_LIMIT_MESSAGE = "You have used today's AI requests. They reset at midnight Pacific.";
