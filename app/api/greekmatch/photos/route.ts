import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { dbError, logError } from "@/lib/api/errors";
import { MAX_PHOTO_BYTES, ownPhotoPaths, reencodePhoto, signPhotos, takeAway } from "@/app/api/greekmatch/photo-files";

const MAX = 6;

/** Takes one of the person's own files away, and its record. False when the file is still there. */
async function discard(service: Awaited<ReturnType<typeof createServiceClient>>, path: string, keep = false): Promise<boolean> {
  const problem = await takeAway(service, [path], keep);
  if (problem) {
    logError("greekmatch.photos.delete", problem);
    return false;
  }
  const record = await service.from("greekmatch_photo_files").delete().eq("path", path);
  if (record.error) logError("greekmatch.photos.record", record.error);
  return true;
}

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
  const picture = await reencodePhoto(Buffer.from(await file.arrayBuffer()));
  if (!picture) return NextResponse.json({ error: "Use a JPEG, PNG or WebP photo." }, { status: 400 });
  if (picture === "unavailable") {
    return NextResponse.json({ error: "Photos can't be added right now. Try again later." }, { status: 503 });
  }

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
  const path = `greekmatch/${user.id}/${randomUUID()}.jpg`;
  const service = await createServiceClient();
  const { error: upErr } = await service.storage.from("photos").upload(path, picture, { contentType: "image/jpeg" });
  // Only a recorded file is ever linked to (migration 324).
  const failed = upErr ?? (await service.from("greekmatch_photo_files").insert({ path })).error;
  if (failed) {
    logError("greekmatch.photos.upload", failed);
    if (!upErr) await discard(service, path);
    return NextResponse.json({ error: "Couldn't upload that photo. Try again." }, { status: 502 });
  }

  const { data, error } = await supabase
    .from("greekmatch_profiles")
    .update({ photos: [...paths, path] })
    .eq("user_id", user.id)
    .select("photos")
    .single();

  if (error) {
    await discard(service, path);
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

  const asked = new URL(request.url).searchParams.get("index") ?? "";
  const index = /^\d{1,2}$/.test(asked) ? Number(asked) : -1;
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

  // While a report about this person is open the file is set aside for it.
  // The answer is the same either way.
  const service = await createServiceClient();
  const { data: held, error: heldError } = await service.rpc("greekmatch_report_open", { p_user: user.id });
  if (heldError) logError("greekmatch.photos.held", heldError);
  // The file goes first: if it can't be removed, it stays listed and can be tried again.
  const gone = !heldError && (await discard(service, removed, Boolean(held)));
  if (!gone) return NextResponse.json({ error: "Couldn't remove that photo. Try again." }, { status: 502 });

  const { data, error } = await supabase
    .from("greekmatch_profiles")
    .update({ photos: paths })
    .eq("user_id", user.id)
    .select("photos")
    .single();

  if (error) return dbError(error, { where: "greekmatch.photos.remove" });

  return NextResponse.json({ photos: await signPhotos(user.id, data?.photos ?? paths) });
}
