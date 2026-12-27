import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { logError } from "@/lib/api/errors";
import { loadActiveMembershipServer } from "@/lib/active-org-membership-server";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data, error } = await supabase
    .from("greekmatch_profiles")
    .select("*, organizations(name, type)")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();

  const membership = await loadActiveMembershipServer(user.id);
  if (!membership) return NextResponse.json({ error: "Not in an organization" }, { status: 403 });
  if (!["fraternity", "sorority"].includes(membership.orgType)) {
    return NextResponse.json({ error: "GreekMatch is only available for Greek organizations" }, { status: 403 });
  }

  const { data, error } = await supabase
    .from("greekmatch_profiles")
    .upsert({
      user_id: user.id,
      org_id: membership.orgId,
      display_name: body.displayName,
      bio: body.bio ?? null,
      gender: body.gender ?? null,
      interested_in: body.interestedIn ?? [],
      interests: body.interests ?? [],
      show_org_name: body.showOrgName ?? true,
      show_full_name: body.showFullName ?? false,
      same_org_ok: body.sameOrgOk ?? false,
      min_age: parseInt(body.minAge ?? "18"),
      max_age: parseInt(body.maxAge ?? "30"),
      // Not paused or is_active: a save keeps a pause, and new rows start on.
    }, { onConflict: "user_id" })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const updates: Record<string, unknown> = {};
  if (body.photos !== undefined) updates.photos = body.photos;
  if (body.bio !== undefined) updates.bio = body.bio;
  // Pausing only: resuming has its own step that checks eligibility.
  if (body.paused === true) updates.paused = true;
  if (body.isActive === false) updates.is_active = false;

  const { data, error } = await supabase
    .from("greekmatch_profiles")
    .update(updates)
    .eq("user_id", user.id)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

/**
 * Deletes the signed-in person's GreekMatch profile. What an open report needs
 * is kept (migration 333), and the answer does not say which happened.
 */
export async function DELETE() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const failed = (error: unknown) => {
    logError("greekmatch.profiles.delete", error);
    return NextResponse.json({ error: "Couldn't delete your GreekMatch profile. Try again." }, { status: 502 });
  };
  const service = await createServiceClient();
  const { data: keep, error } = await service.rpc("greekmatch_leave", { p_user: user.id });
  if (error) return failed(error);

  if (!keep) {
    const folder = `greekmatch/${user.id}`;
    const files = await service.storage.from("photos").list(folder, { limit: 1000 });
    if (files.error) return failed(files.error);
    const paths = (files.data ?? []).map((f) => `${folder}/${f.name}`);
    if (paths.length) {
      const gone = await service.storage.from("photos").remove(paths);
      if (gone.error) return failed(gone.error);
      const records = await service.from("greekmatch_photo_files").delete().in("path", paths);
      if (records.error) logError("greekmatch.photos.record", records.error);
    }
  }
  return NextResponse.json({ deleted: true });
}
