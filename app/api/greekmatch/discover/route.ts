import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { loadActiveMembershipServer } from "@/lib/active-org-membership-server";
import { signPhotos } from "@/app/api/greekmatch/photo-files";
import { rankGreekMatchCandidates } from "@/lib/greekmatch-scorer";
import { dbError } from "@/lib/api/errors";
import { isTodayInZone, resolveTimeZone } from "@/lib/datetime";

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

  const profileSuspended = Boolean(mine.suspended_at);
  // A person's own pause is not a suspension, and is said so.
  const paused = Boolean(mine.paused || !mine.is_active);

  if (profileSuspended || paused) {
    return NextResponse.json({
      myProfile: mine,
      candidates: [],
      seenCount: 0,
      profileSuspended,
      paused,
    });
  }

  // People are matched within a campus, so a chapter with none set sees nobody.
  const { data: chapter } = await supabase.from("organizations").select("campus, timezone").eq("id", mine.org_id).maybeSingle();
  const noCampus = Boolean(chapter) && !String(chapter?.campus ?? "").trim();

  const zone = resolveTimeZone(chapter?.timezone);
  const { data: seen } = await supabase
    .from("greekmatch_interactions")
    .select("target_id, created_at")
    .eq("actor_id", user.id);

  // The database leaves out answered and blocked people before cutting the
  // page, and sends a card: nothing private comes with it.
  const { data: cards, error } = await supabase.rpc("greekmatch_cards", { p_ids: null, p_limit: 40 });
  if (error) return dbError(error, { where: "greekmatch.discover", fallback: "Couldn't load people. Try again." });

  const ranked = rankGreekMatchCandidates(
    mine as Parameters<typeof rankGreekMatchCandidates>[0],
    (cards ?? []) as Parameters<typeof rankGreekMatchCandidates>[1],
  );

  // Signed here, for the people the database has just returned as visible.
  const candidatesWithPhotos = await Promise.all(
    ranked.map(async (c) => {
      const card = c as typeof c & { user_id: string; photos?: unknown };
      return { ...card, photos: (await signPhotos(card.user_id, card.photos)).filter(Boolean) };
    }),
  );

  return NextResponse.json({
    myProfile: {
      ...mine,
      photos: await signPhotos(user.id, mine.photos),
    },
    candidates: candidatesWithPhotos,
    seenCount: (seen ?? []).filter((s) => s.created_at && isTodayInZone(String(s.created_at), zone)).length,
    profileSuspended: false,
    noCampus,
  });
}
