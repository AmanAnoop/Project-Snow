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

/**
 * The chapter's photo rules. A chapter that never set any has the defaults.
 * Null when they aren't known: the read failed, the chapter wasn't found, or
 * the saved upload rule isn't one of ours. Callers answer "try again" and never
 * use the defaults, which let every member upload.
 */
export async function getOrgPhotoPermissions(
  supabase: SupabaseClient,
  orgId: string,
): Promise<PhotoPermissions | null> {
  const { data, error } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .maybeSingle();
  if (error || !data) {
    console.error("[photos] could not read the chapter's photo rules", error?.code ?? "no chapter");
    return null;
  }

  const saved = ((data.settings ?? {}) as { photo_permissions?: Partial<PhotoPermissions> | null }).photo_permissions ?? {};
  const rules = { ...DEFAULT_PHOTO_PERMISSIONS, ...saved };
  if (!Object.hasOwn(UPLOAD_PERMISSIONS, String(rules.who_can_upload))) {
    console.error("[photos] unknown upload rule for a chapter");
    return null;
  }
  return rules;
}

/** The answer when the chapter's photo rules aren't known. */
export const PHOTO_RULES_UNKNOWN = "We couldn't check your chapter's photo rules. Try again.";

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
