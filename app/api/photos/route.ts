import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { attachPhotoDisplayUrls, OFFERED_FOR_POSTS } from "@/lib/photo-access";
import { createPrivateFileLinks } from "@/lib/supabase/private-files";
import { createClient } from "@/lib/supabase/server";
import { createNotification } from "@/lib/notifications";
import { getMemberRole } from "@/lib/api-org-role";
import {
  canUploadPhotos,
  getOrgPhotoPermissions,
  PHOTO_RULES_UNKNOWN,
  initialInstagramReady,
  initialPhotoStatus,
} from "@/lib/photo-permissions";

async function withDisplayUrls<T extends { url?: string | null; storage_path?: string | null }>(
  supabase: Awaited<ReturnType<typeof createClient>>,
  rows: T[],
) {
  const resolved = await attachPhotoDisplayUrls(supabase, rows);
  return resolved.map((p) => ({ ...p, url: p.display_url ?? p.url }));
}

const PAGE = 48;
const VIEWS = ["photos", "pending", "instagram", "approved"] as const;
type View = (typeof VIEWS)[number];

/**
 * One page of an album, newest first, with a link for each photo. `next` is
 * the place to go on from, so photos added meanwhile never shift the pages.
 * The first page also counts every tab.
 */
async function albumPage(supabase: Awaited<ReturnType<typeof createClient>>, albumId: string, view: View, after: string | null) {
  const place = after === null ? null : /^(\d{4}-\d{2}-\d{2}T[0-9:.+Z-]{8,24})_([0-9a-f-]{36})$/i.exec(after);
  if (after !== null && !place) return NextResponse.json({ error: "Reload the album and try again." }, { status: 400 });

  const inView = (which: View, count: boolean) => {
    const query = supabase.from("photos").select(count ? "id" : "*", count ? { count: "exact", head: true } : undefined).eq("album_id", albumId);
    if (which === "pending") return query.eq("status", "pending");
    if (which === "instagram") return query.eq("is_instagram_ready", true);
    return which === "approved" ? query.eq("status", "approved") : query;
  };
  let rows = inView(view, false);
  if (place) rows = rows.or(`created_at.lt."${place[1]}",and(created_at.eq."${place[1]}",id.lt.${place[2]})`);
  const [page, ...counts] = await Promise.all([
    rows.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE + 1),
    ...(place ? [] : VIEWS.map((which) => inView(which, true))),
  ]);
  const error = page.error ?? counts.find((c) => c.error)?.error;
  if (error) return dbError(error, { where: "photos.album", fallback: "Couldn't load these photos. Try again." });

  const found = (page.data ?? []) as unknown as Array<{ id: string; org_id: string; created_at: string; url: string; storage_path: string }>;
  const shown = found.slice(0, PAGE);
  const links = shown.length ? await createPrivateFileLinks(supabase, { bucket: "photos", owner: { orgId: shown[0].org_id }, canView: true, stored: shown.map((p) => p.storage_path), expiresInSeconds: 3600 }) : [];
  const last = shown.at(-1);
  return NextResponse.json({
    photos: shown.map((p, i) => ({ ...p, url: links[i] ?? p.url })),
    next: found.length > PAGE && last ? `${last.created_at}_${last.id}` : null,
    ...(place ? {} : { counts: Object.fromEntries(VIEWS.map((which, i) => [which, counts[i].count ?? 0])) }),
  });
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const albumId = searchParams.get("album_id");
  const orgId = searchParams.get("org_id");
  const limit = parseInt(searchParams.get("limit") ?? "100", 10);

  if (albumId && searchParams.get("paged")) {
    const view = VIEWS.find((v) => v === searchParams.get("view")) ?? "photos";
    return albumPage(supabase, albumId, view, searchParams.get("after"));
  }

  if (albumId) {
    const { data, error } = await supabase
      .from("photos")
      .select("*")
      .eq("album_id", albumId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(await withDisplayUrls(supabase, (data ?? []) as Array<{ url?: string; storage_path?: string }>));
  }

  // The whole chapter's photos are listed to choose some for a post.
  if (orgId) {
    const { data, error } = await supabase
      .from("photos")
      .select("id, url, storage_path, caption, uploader_name, created_at, status, album_id")
      .eq("org_id", orgId)
      .in("status", OFFERED_FOR_POSTS)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(await withDisplayUrls(supabase, (data ?? []) as Array<{ url?: string; storage_path?: string }>));
  }

  return NextResponse.json({ error: "album_id or org_id required" }, { status: 400 });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, albumId, url, storagePath, caption } = await request.json();

  if (!storagePath || !orgId) {
    return NextResponse.json({ error: "storagePath and orgId required" }, { status: 400 });
  }

  const role = await getMemberRole(supabase, user.id, String(orgId));
  const perms = await getOrgPhotoPermissions(supabase, String(orgId));
  if (!perms) return NextResponse.json({ error: PHOTO_RULES_UNKNOWN }, { status: 503 });
  const mayUpload = role ? await canUploadPhotos(supabase, String(orgId), perms) : false;
  if (mayUpload === null) return NextResponse.json({ error: "Couldn't check your access. Try again." }, { status: 503 });
  if (!mayUpload) {
    return NextResponse.json({ error: "Your chapter restricts photo uploads to officers or the PR team" }, { status: 403 });
  }

  const status = initialPhotoStatus(perms);

  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name")
    .eq("id", user.id)
    .maybeSingle();

  const resolvedUrl = url ?? storagePath;

  const { data, error } = await supabase.from("photos").insert({
    org_id: orgId,
    album_id: albumId,
    uploaded_by: user.id,
    uploader_name: profile?.full_name ?? null,
    url: resolvedUrl,
    storage_path: storagePath,
    caption: caption ?? null,
    status,
    is_instagram_ready: initialInstagramReady(perms, status),
    approved_by: status === "approved" ? user.id : null,
    approved_at: status === "approved" ? new Date().toISOString() : null,
  }).select().single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { photoId, status, isInstagramReady, isOfficerOnly, doNotPost, alcoholFlagged } = await request.json();

  const { data: before } = await supabase.from("photos").select("status, uploaded_by, org_id, caption").eq("id", photoId).single();
  const perms = before?.org_id
    ? await getOrgPhotoPermissions(supabase, String(before.org_id))
    : null;

  const updates: Record<string, unknown> = {};
  if (status !== undefined) {
    updates.status = status;
    if (status === "approved") {
      updates.approved_by = user.id;
      updates.approved_at = new Date().toISOString();
      if (doNotPost === undefined) updates.do_not_post = false;
      if (isInstagramReady === undefined && perms?.auto_instagram_ready) {
        updates.is_instagram_ready = true;
      }
    }
  }
  if (isInstagramReady !== undefined) updates.is_instagram_ready = isInstagramReady;
  if (isOfficerOnly !== undefined) updates.is_officer_only = isOfficerOnly;
  if (doNotPost !== undefined) updates.do_not_post = doNotPost;
  if (alcoholFlagged !== undefined) updates.alcohol_flagged = alcoholFlagged;

  const { data, error } = await supabase.from("photos").update(updates).eq("id", photoId).select().single();
  // The database refuses when someone in the photo asked not to be posted, and says so.
  if (error) return dbError(error, { where: "photos.PATCH", fallback: "The photo wasn't changed. Try again." });

  if (
    status === "approved"
    && before?.status !== "approved"
    && before?.uploaded_by
    && before.uploaded_by !== user.id
  ) {
    await createNotification(supabase, {
      userId: String(before.uploaded_by),
      orgId: String(before.org_id),
      type: "photo_approval",
      title: "Photo approved",
      body: before.caption ? `"${before.caption}" was approved for posting.` : "Your photo was approved for posting.",
      link: "/social",
    });
  }

  return NextResponse.json(data);
}
