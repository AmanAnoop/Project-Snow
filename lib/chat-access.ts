import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Permission } from "@/lib/permissions";

/**
 * Chat and message access through the shared permission system: a person's
 * role plus every seat they hold (has_permission / effective_permissions in
 * the database). Always pass the signed-in person's client.
 */

/** Any of these lets someone moderate chats (hide, pin, clear, time out, manage rooms). */
export const CHAT_MODERATION_PERMISSIONS: readonly Permission[] = ["send_mass_texts", "manage_events", "manage_org_settings"];

/** The signed-in person's permissions in a chapter. Empty when it can't be checked. */
export async function callerPermissions(supabase: SupabaseClient, orgId: string): Promise<Set<string>> {
  const { data, error } = await supabase.rpc("effective_permissions", { p_org_id: orgId });
  if (error || !Array.isArray(data)) return new Set();
  return new Set((data as unknown[]).map((p) => String(p)));
}

export function canModerateWith(can: (permission: Permission) => boolean): boolean {
  return CHAT_MODERATION_PERMISSIONS.some((p) => can(p));
}

export async function canModerateChats(supabase: SupabaseClient, orgId: string): Promise<boolean> {
  const perms = await callerPermissions(supabase, orgId);
  return CHAT_MODERATION_PERMISSIONS.some((p) => perms.has(p));
}

/** Null when the caller holds at least one of the permissions; otherwise a plain refusal. */
export async function requireAnyPermission(
  supabase: SupabaseClient,
  orgId: string,
  permissions: readonly Permission[],
): Promise<NextResponse | null> {
  const { data, error } = await supabase.rpc("effective_permissions", { p_org_id: orgId });
  if (error) return NextResponse.json({ error: "Couldn't check your access. Try again." }, { status: 503 });
  const held = new Set(((data ?? []) as unknown[]).map((p) => String(p)));
  if (permissions.some((p) => held.has(p))) return null;
  return NextResponse.json({ error: "You don't have permission to do this." }, { status: 403 });
}

export function canPostInRoom(params: {
  canModerate: boolean;
  announcementsOnly: boolean;
  isReply: boolean;
}): boolean {
  if (params.isReply) return true;
  if (!params.announcementsOnly) return true;
  return params.canModerate;
}

export async function ensureRoomMember(
  supabase: SupabaseClient,
  roomId: string,
  userId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("chat_room_members")
    .select("id, timeout_until")
    .eq("room_id", roomId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!data) return false;
  if (data.timeout_until && new Date(String(data.timeout_until)) > new Date()) {
    return false;
  }
  return true;
}

export function dmUserPair(a: string, b: string): string[] {
  return [a, b].sort();
}
