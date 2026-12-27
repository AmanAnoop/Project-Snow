import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import JSZip from "jszip";
import { createClient } from "@/lib/supabase/server";
import { isHeldBack, photoDisplayUrl } from "@/lib/photo-access";
import { requireAnyPermission } from "@/lib/api-org-role";

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, photoIds, caption, albumTitle } = await request.json();
  if (!orgId || !Array.isArray(photoIds) || photoIds.length === 0) {
    return NextResponse.json({ error: "orgId and photoIds required" }, { status: 400 });
  }

  const denied = await requireAnyPermission(supabase, orgId, ["approve_photos", "manage_events"]);
  if (denied) return denied;

  const { data: found, error } = await supabase
    .from("photos")
    .select("id, storage_path, url, caption, is_instagram_ready, status, do_not_post, held_for_person")
    .eq("org_id", orgId)
    .in("id", photoIds);

  if (error) return dbError(error, { where: "social.content-pack.POST" });
  if (!found?.length) return NextResponse.json({ error: "No photos found" }, { status: 404 });
  // Checked again here, whatever the screen chose: approved, and nobody in it asked not to be posted.
  const photos = found.filter((p) => p.status === "approved" && !isHeldBack(p));
  const leftOut = found.length - photos.length;
  if (photos.length === 0) return NextResponse.json({ error: "None of these photos are approved for posting." }, { status: 409 });

  const zip = new JSZip();
  const manifest: string[] = [
    `TouseOS Content Pack`,
    `Album: ${albumTitle ?? "Chapter photos"}`,
    `Generated: ${new Date().toISOString()}`,
    ``,
    `CAPTION:`,
    caption || "(no caption provided)",
    ``,
    `PHOTOS (${photos.length}):`,
  ];

  const carouselOrder = photos
    .filter((p) => p.is_instagram_ready !== false)
    .map((p, i) => ({
      position: i + 1,
      photoId: p.id,
      caption: p.caption ?? "",
      instagramReady: Boolean(p.is_instagram_ready),
    }));

  let index = 0;
  for (const photo of photos) {
    index += 1;
    const displayUrl = await photoDisplayUrl(supabase, photo);
    manifest.push(`${index}. ${photo.caption ?? "Untitled"} — ${displayUrl ?? photo.url ?? photo.id}`);

    if (photo.storage_path) {
      const { data: blob, error: dlErr } = await supabase.storage
        .from("photos")
        .download(photo.storage_path);
      if (!dlErr && blob) {
        const ext = photo.storage_path.split(".").pop() ?? "jpg";
        zip.file(`photos/${String(index).padStart(2, "0")}-${photo.id.slice(0, 8)}.${ext}`, blob);
      }
    }
  }

  if (leftOut > 0) {
    manifest.push("", leftOut === 1 ? "1 photo was left out because it isn't approved for posting." : `${leftOut} photos were left out because they aren't approved for posting.`);
  }
  manifest.push("", "PR: Review for alcohol, non-members, consent, and chapter guidelines before posting.");
  zip.file("README.txt", manifest.join("\n"));
  zip.file("caption.txt", caption || "");
  zip.file("post-order.json", JSON.stringify({
    albumTitle: albumTitle ?? "Chapter photos",
    generatedAt: new Date().toISOString(),
    caption: caption || "",
    carousel: carouselOrder,
    note: "Post in carousel order. Only photos marked Instagram-ready are included in the carousel array.",
  }, null, 2));

  const zipBlob = await zip.generateAsync({ type: "nodebuffer" });
  const filename = `content-pack-${(albumTitle ?? "album").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.zip`;

  return new NextResponse(new Uint8Array(zipBlob), {
    headers: {
      "Content-Type": "application/zip",
      "X-Photos-Left-Out": String(leftOut),
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}
