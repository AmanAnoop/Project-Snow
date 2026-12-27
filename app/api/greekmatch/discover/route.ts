import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadActiveMembershipServer } from "@/lib/active-org-membership-server";
import { photoDisplayUrl } from "@/lib/photo-access";
import { rankGreekMatchCandidates } from "@/lib/greekmatch-scorer";
import { dbError } from "@/lib/api/errors";

async function resolvePhotos(
  supabase: Awaited<ReturnType<typeof createClient>>,
  photos: unknown,
): Promise<string[]> {
  if (!Array.isArray(photos)) return [];
  const out: string[] = [];
  for (const p of photos) {
    const s = String(p);
    if (s.startsWith("http")) {
      out.push(s);
      continue;
    }
    const url = await photoDisplayUrl(supabase, { storage_path: s });
    if (url) out.push(url);
  }
  return out;
}

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const membership = await loadActiveMembershipServer(user.id);
  if (!membership) return NextResponse.json({ error: "Not in an organization" }, { status: 403 });
  if (!["fraternity", "sorority"].includes(membership.orgType)) {
    return NextResponse.json({ error: "GreekMatch is only for Greek organizations" }, { status: 403 });
  }

  const { data: mine } = await supabase
    .from("greekmatch_profiles")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!mine) {
    return NextResponse.json({ myProfile: null, candidates: [], seenCount: 0, profileSuspended: false });
  }

  const profileSuspended = Boolean(mine.paused || !mine.is_active || mine.suspended_at);

  if (profileSuspended) {
    return NextResponse.json({
      myProfile: mine,
      candidates: [],
      seenCount: 0,
      profileSuspended: true,
    });
  }

  // People are matched within a campus, so a chapter with none set sees nobody.
  const { data: chapter } = await supabase.from("organizations").select("campus").eq("id", mine.org_id).maybeSingle();
  const noCampus = Boolean(chapter) && !String(chapter?.campus ?? "").trim();

  const { data: seen } = await supabase
    .from("greekmatch_interactions")
    .select("target_id")
    .eq("actor_id", user.id);

  // The database leaves out answered and blocked people before cutting the
  // page, and sends a card: nothing private comes with it.
  const { data: cards, error } = await supabase.rpc("greekmatch_cards", { p_ids: null, p_limit: 40 });
  if (error) return dbError(error, { where: "greekmatch.discover", fallback: "Couldn't load people. Try again." });

  const ranked = rankGreekMatchCandidates(
    mine as Parameters<typeof rankGreekMatchCandidates>[0],
    (cards ?? []) as Parameters<typeof rankGreekMatchCandidates>[1],
  );

  const candidatesWithPhotos = await Promise.all(
    ranked.map(async (c) => ({
      ...c,
      photos: await resolvePhotos(supabase, (c as { photos?: unknown }).photos),
    })),
  );

  return NextResponse.json({
    myProfile: {
      ...mine,
      photos: await resolvePhotos(supabase, mine.photos),
    },
    candidates: candidatesWithPhotos,
    seenCount: seen?.length ?? 0,
    profileSuspended: false,
    noCampus,
  });
}
