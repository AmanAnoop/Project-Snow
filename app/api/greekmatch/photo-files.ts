/**
 * GreekMatch photo files. A photo is decoded and drawn again as a plain JPEG,
 * so nothing but the picture survives (no location, camera or comments), then
 * stored under a name the app chooses and recorded as processed. Links are
 * made only for recorded files, only for a person the database has let the
 * viewer see, and only for a short time.
 */
import { createServiceClient } from "@/lib/supabase/server";
import { logError } from "@/lib/api/errors";

export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const ACCEPTED = new Set(["jpeg", "png", "webp"]);

/**
 * Takes files out of a person's folder: deleted, or, while a report needs them,
 * moved where only the server reaches. Links already given out stop working and
 * the path can't be listed again, whichever happened. Null when done.
 */
export async function takeAway(service: Awaited<ReturnType<typeof createServiceClient>>, paths: string[], keep: boolean): Promise<unknown> {
  if (!paths.length) return null;
  const bucket = service.storage.from("photos");
  if (!keep) return (await bucket.remove(paths)).error;
  for (const path of paths) {
    const { error } = await bucket.move(path, path.replace(/^greekmatch\//, "greekmatch-held/"));
    if (error) return error;
  }
  return null;
}

/**
 * The picture redrawn, null when it isn't a whole JPEG, PNG or WebP, or
 * "unavailable" where the image library is missing: then nothing is stored.
 */
export async function reencodePhoto(file: Buffer): Promise<Buffer | null | "unavailable"> {
  let sharp: typeof import("sharp").default;
  try {
    // Loaded here: it is installed with Next as an optional part, so it can be absent.
    sharp = (await import("sharp")).default;
  } catch (error) {
    logError("greekmatch.photos.library", error);
    return "unavailable";
  }
  try {
    const image = sharp(file, { limitInputPixels: 40_000_000 });
    const { format } = await image.metadata();
    if (!format || !ACCEPTED.has(format)) return null;
    // Turned as the camera noted, since the note itself is not kept.
    return await image
      .rotate()
      .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 85 })
      .toBuffer();
  } catch {
    return null;
  }
}

/** The entries that are files in this person's own GreekMatch folder. */
export function ownPhotoPaths(userId: string, stored: unknown): string[] {
  if (!Array.isArray(stored)) return [];
  const folder = `greekmatch/${userId}/`;
  return stored.map(String).filter((p) => p.startsWith(folder) && !p.includes("..") && p.length > folder.length);
}

/**
 * Ten-minute links, in the same order as the person's own paths. "" where there
 * is none: a photo stored before processing stays private until it is added
 * again. Call it only for a person the database has let the viewer see.
 */
export async function signPhotos(userId: string, stored: unknown): Promise<string[]> {
  const paths = ownPhotoPaths(userId, stored);
  if (!paths.length) return [];
  const service = await createServiceClient();
  const recorded = await service.from("greekmatch_photo_files").select("path").in("path", paths);
  if (recorded.error) logError("greekmatch.photos", recorded.error);
  const processed = new Set((recorded.data ?? []).map((row) => row.path as string));
  const wanted = paths.filter((p) => processed.has(p));
  if (!wanted.length) return paths.map(() => "");
  const { data, error } = await service.storage.from("photos").createSignedUrls(wanted, 600);
  if (error) logError("greekmatch.photos", error);
  const links = new Map((data ?? []).map((row) => [row.path, row.error ? "" : row.signedUrl]));
  return paths.map((p) => links.get(p) ?? "");
}
