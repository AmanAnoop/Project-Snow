/** Pause, resume and delete. Each returns why it failed, or null when done. */
import type { SupabaseClient } from "@supabase/supabase-js";

export async function setPaused(supabase: SupabaseClient, userId: string, paused: boolean): Promise<string | null> {
  const { data, error } = await supabase.from("greekmatch_profiles")
    // Resuming also turns back on a profile switched off by the old "opt out".
    .update(paused ? { paused: true } : { paused: false, is_active: true })
    .eq("user_id", userId).select("user_id").maybeSingle();
  return error || !data ? `Couldn't ${paused ? "pause" : "resume"} GreekMatch. Try again.` : null;
}

export async function deleteProfile(supabase: SupabaseClient, userId: string): Promise<string | null> {
  const { data: keepFiles, error } = await supabase.rpc("greekmatch_leave");
  if (error) return "Couldn't delete your GreekMatch profile. Try again.";
  if (keepFiles) return null;
  const folder = `greekmatch/${userId}`;
  const files = await supabase.storage.from("photos").list(folder);
  const paths = (files.data ?? []).map((f) => `${folder}/${f.name}`);
  const gone = paths.length ? await supabase.storage.from("photos").remove(paths) : { error: null };
  return files.error || gone.error ? "Your profile is deleted, but some photo files couldn't be removed. Contact TouseOS." : null;
}
