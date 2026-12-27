import { getStoredFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";
import { createServiceClient } from "@/lib/supabase/server";

/** Whether this chapter has closeout after rush (`recruitment_closeout`). Off if unsure. */
export async function closeoutOn(orgId: string): Promise<boolean> {
  const service = await createServiceClient();
  const [flags, org] = await Promise.all([
    getStoredFeatureFlags(service),
    service.from("organizations").select("settings").eq("id", orgId).maybeSingle(),
  ]);
  if (org.error || !org.data) return false;
  return resolveOrgFeatureFlags(flags, [org.data.settings]).recruitment_closeout === true;
}

/** The chapter's setting; anything else means keep everything. */
export const REMOVE_CONTACTS_SETTING = "recruit_closeout_removes_contacts";
