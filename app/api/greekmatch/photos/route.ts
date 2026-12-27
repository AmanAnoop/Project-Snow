import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { dbError, logError } from "@/lib/api/errors";
import { cleanImage, MAX_PHOTO_BYTES, ownPhotoPaths, signPhotos } from "@/app/api/greekmatch/photo-files";

const MAX = 6;

/** Resolve display URLs for profile photo editor */
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await supabase
    .from("greekmatch_profiles")
    .select("photos")
    .eq("user_id", user.id)
    .maybeSingle();

  return NextResponse.json({ photos: await signPhotos(user.id, profile?.photos) });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const formData = await request.formData();
  const file = formData.get("file");
  if (!file || !(file instanceof Blob)) {
    return NextResponse.json({ error: "file required" }, { status: 400 });
  }

  if (file.size > MAX_PHOTO_BYTES) {
    return NextResponse.json({ error: "That photo is over 4 MB. Choose a smaller one." }, { status: 413 });
  }
  // The contents say what it is, not the name or type the browser sent.
  const clean = cleanImage(Buffer.from(await file.arrayBuffer()));
  if (!clean) return NextResponse.json({ error: "Use a JPEG, PNG or WebP photo." }, { status: 400 });

  const { data: profile, error: readError } = await supabase
    .from("greekmatch_profiles")
    .select("photos")
    .eq("user_id", user.id)
    .maybeSingle();
  if (readError) return dbError(readError, { where: "greekmatch.photos.read" });
  if (!profile) return NextResponse.json({ error: "Save your GreekMatch profile first, then add photos." }, { status: 409 });

  const paths = ownPhotoPaths(user.id, profile.photos);
  if (paths.length >= MAX) {
    return NextResponse.json({ error: `Maximum ${MAX} photos` }, { status: 400 });
  }

  // Only the server can put a file here (migration 324), under a name it chose.
  const path = `greekmatch/${user.id}/${randomUUID()}.${clean.ext}`;
  const service = await createServiceClient();
  const { error: upErr } = await service.storage.from("photos").upload(path, clean.bytes, { contentType: clean.mime });
  if (upErr) {
    logError("greekmatch.photos.upload", upErr);
    return NextResponse.json({ error: "Couldn't upload that photo. Try again." }, { status: 502 });
  }

  const { data, error } = await supabase
    .from("greekmatch_profiles")
    .update({ photos: [...paths, path] })
    .eq("user_id", user.id)
    .select("photos")
    .single();

  if (error) {
    await service.storage.from("photos").remove([path]);
    return dbError(error, { where: "greekmatch.photos.save" });
  }

  return NextResponse.json({ photos: await signPhotos(user.id, data?.photos), storagePath: path });
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const index = parseInt(new URL(request.url).searchParams.get("index") ?? "-1", 10);
  const { data: profile } = await supabase
    .from("greekmatch_profiles")
    .select("photos")
    .eq("user_id", user.id)
    .single();

  const paths = ownPhotoPaths(user.id, profile?.photos);
  if (index < 0 || index >= paths.length) {
    return NextResponse.json({ error: "Invalid index" }, { status: 400 });
  }
  const [removed] = paths.splice(index, 1);

  const { data, error } = await supabase
    .from("greekmatch_profiles")
    .update({ photos: paths })
    .eq("user_id", user.id)
    .select("photos")
    .single();

  if (error) return dbError(error, { where: "greekmatch.photos.remove" });

  // The file goes too, not only the listing.
  const { error: gone } = await supabase.storage.from("photos").remove([removed]);
  if (gone) logError("greekmatch.photos.delete", gone);

  return NextResponse.json({ photos: await signPhotos(user.id, data?.photos ?? paths) });
}
