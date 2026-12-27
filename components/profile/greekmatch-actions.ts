/** Pause, resume and delete. Each returns why it failed, or null when done. */
import type { SupabaseClient } from "@supabase/supabase-js";

export async function setPaused(supabase: SupabaseClient, userId: string, paused: boolean): Promise<string | null> {
  if (!paused) {
    // Checks eligibility and resumes in one step (migration 333).
    const { error } = await supabase.rpc("greekmatch_resume");
    if (!error) return null;
    return error.code === "42501"
      ? "You can't resume right now. GreekMatch needs an active place in a Greek chapter that has it on."
      : "Couldn't resume GreekMatch. Try again.";
  }
  const { data, error } = await supabase.from("greekmatch_profiles")
    .update({ paused: true }).eq("user_id", userId).select("user_id").maybeSingle();
  return error || !data ? "Couldn't pause GreekMatch. Try again." : null;
}

/** The server decides what is kept; the answer is the same either way. */
export async function deleteProfile(): Promise<string | null> {
  const ok = await fetch("/api/greekmatch/profiles", { method: "DELETE" }).then((res) => res.ok, () => false);
  return ok ? null : "Couldn't delete your GreekMatch profile. Try again.";
}
