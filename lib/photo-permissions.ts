import type { SupabaseClient } from "@supabase/supabase-js";
import type { Permission } from "@/lib/permissions";

export interface PhotoPermissions {
  who_can_upload: "all_members" | "officers_only" | "pr_team";
  require_approval: boolean;
  auto_instagram_ready: boolean;
  officer_only_albums: boolean;
}

export const DEFAULT_PHOTO_PERMISSIONS: PhotoPermissions = {
  who_can_upload: "all_members",
  require_approval: true,
  auto_instagram_ready: false,
  officer_only_albums: false,
};

export async function getOrgPhotoPermissions(
  supabase: SupabaseClient,
  orgId: string,
): Promise<PhotoPermissions> {
  const { data } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .maybeSingle();

  const settings = (data?.settings ?? {}) as Record<string, unknown>;
  const saved = (settings.photo_permissions ?? {}) as Partial<PhotoPermissions>;
  return { ...DEFAULT_PHOTO_PERMISSIONS, ...saved };
}

/** Which permissions let someone add photos, for each setting. Null means every member may. */
const UPLOAD_PERMISSIONS: Record<PhotoPermissions["who_can_upload"], Permission[] | null> = {
  all_members: null,
  officers_only: ["manage_org_settings", "approve_photos", "manage_events"],
  pr_team: ["approve_photos", "manage_events"],
};

/**
 * Whether the signed-in person may add photos, asked of the database, so a seat
 * counts as much as a role. Null when it couldn't be checked. The caller has
 * already made sure they are an active member.
 */
export async function canUploadPhotos(supabase: SupabaseClient, orgId: string, perms: PhotoPermissions): Promise<boolean | null> {
  const needed = UPLOAD_PERMISSIONS[perms.who_can_upload];
  if (!needed) return true;
  const answers = await Promise.all(needed.map((p) => supabase.rpc("has_permission", { p_org_id: orgId, p_permission: p })));
  if (answers.some((a) => a.data === true)) return true;
  return answers.some((a) => a.error) ? null : false;
}

export function initialPhotoStatus(perms: PhotoPermissions): "pending" | "approved" {
  return perms.require_approval ? "pending" : "approved";
}

export function initialInstagramReady(perms: PhotoPermissions, status: string): boolean {
  return status === "approved" && perms.auto_instagram_ready;
}
