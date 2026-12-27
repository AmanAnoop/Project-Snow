/**
 * GreekMatch photo files. A photo is checked by its contents, stripped of
 * everything that isn't the picture (location, camera, comments) and stored
 * under a name the app chooses. Links to it are short lived and made only
 * after the database has said this person may be seen.
 */
import { createServiceClient } from "@/lib/supabase/server";
import { logError } from "@/lib/api/errors";

export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

type Clean = { bytes: Buffer; mime: "image/jpeg" | "image/png" | "image/webp"; ext: "jpg" | "png" | "webp" };

/** An Exif block holding only which way up the picture is. */
function orientationOnly(orientation: number): Buffer {
  return Buffer.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8,
    0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
}

function orientationOf(exif: Buffer): number {
  if (exif.toString("latin1", 0, 6) !== "Exif\0\0" || exif.length < 16) return 1;
  const tiff = exif.subarray(6);
  const big = tiff.toString("latin1", 0, 2) === "MM";
  const u16 = (at: number) => (big ? tiff.readUInt16BE(at) : tiff.readUInt16LE(at));
  const first = big ? tiff.readUInt32BE(4) : tiff.readUInt32LE(4);
  if (first + 2 > tiff.length) return 1;
  for (let i = 0; i < u16(first); i++) {
    const at = first + 2 + i * 12;
    if (at + 12 > tiff.length) break;
    if (u16(at) === 0x0112) return u16(at + 8);
  }
  return 1;
}

function jpeg(file: Buffer): Buffer | null {
  const out: Buffer[] = [file.subarray(0, 2)];
  let at = 2;
  let turned = 1;
  while (at + 2 <= file.length) {
    if (file[at] !== 0xff) return null;
    const marker = file[at + 1];
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0xd9) {
      // Whatever follows the end (some phones add a second picture) is left out.
      out.push(file.subarray(at, at + 2));
      if (turned >= 2 && turned <= 8) out.splice(1, 0, orientationOnly(turned));
      return Buffer.concat(out);
    }
    if (at + 4 > file.length) return null;
    let end = at + 2 + file.readUInt16BE(at + 2);
    if (end > file.length) return null;
    const body = file.subarray(at + 4, end);
    if (marker === 0xe1) turned = turned === 1 ? orientationOf(body) : turned;
    // Application and comment blocks carry the metadata. Kept: the JFIF
    // header, the colour profile and Adobe's colour marker.
    const extra = marker === 0xfe || (marker >= 0xe0 && marker <= 0xef);
    const needed = marker === 0xee
      || (marker === 0xe0 && body.toString("latin1", 0, 5) === "JFIF\0")
      || (marker === 0xe2 && body.toString("latin1", 0, 12) === "ICC_PROFILE\0");
    if (marker === 0xda) {
      // The picture data runs to the next real marker.
      while (end + 1 < file.length && !(file[end] === 0xff && file[end + 1] !== 0 && (file[end + 1] < 0xd0 || file[end + 1] > 0xd7))) end += 1;
    }
    if (!extra || needed) out.push(file.subarray(at, end));
    at = end;
  }
  return null;
}

const PNG_KEPT = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "bKGD", "pHYs", "sPLT", "acTL", "fcTL", "fdAT"]);

function png(file: Buffer): Buffer | null {
  const out: Buffer[] = [file.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= file.length) {
    const end = at + 12 + file.readUInt32BE(at);
    if (end > file.length) return null;
    const type = file.toString("latin1", at + 4, at + 8);
    if (PNG_KEPT.has(type)) out.push(file.subarray(at, end));
    if (type === "IEND") return Buffer.concat(out);
    at = end;
  }
  return null;
}

const WEBP_KEPT = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);

function webpChunks(data: Buffer): Buffer[] | null {
  const out: Buffer[] = [];
  let at = 0;
  while (at < data.length) {
    if (at + 8 > data.length) return null;
    const id = data.toString("latin1", at, at + 4);
    const length = data.readUInt32LE(at + 4);
    if (at + 8 + length > data.length) return null;
    const end = at + 8 + length + (length % 2);
    if (WEBP_KEPT.has(id)) {
      const chunk = Buffer.from(data.subarray(at, end));
      // The header says which extras follow; those are gone now.
      if (id === "VP8X" && length >= 1) chunk[8] &= ~0x0c;
      if (id === "ANMF" && length >= 16) {
        const inner = webpChunks(chunk.subarray(24, 8 + length));
        if (!inner) return null;
        const body = Buffer.concat([chunk.subarray(8, 24), ...inner]);
        const head = Buffer.from(chunk.subarray(0, 8));
        head.writeUInt32LE(body.length, 4);
        out.push(head, body);
      } else out.push(chunk);
    }
    at = end;
  }
  return out;
}

function webp(file: Buffer): Buffer | null {
  const end = 8 + file.readUInt32LE(4);
  if (end > file.length) return null;
  const chunks = webpChunks(file.subarray(12, end));
  if (!chunks?.length) return null;
  const body = Buffer.concat([Buffer.from("WEBP"), ...chunks]);
  const head = Buffer.from("RIFF\0\0\0\0");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

/** The picture without its metadata, or null when it isn't a whole JPEG, PNG or WebP. */
export function cleanImage(file: Buffer): Clean | null {
  if (file.length >= 4 && file[0] === 0xff && file[1] === 0xd8) {
    const bytes = jpeg(file);
    return bytes && { bytes, mime: "image/jpeg", ext: "jpg" };
  }
  if (file.length >= 8 && file.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    const bytes = png(file);
    return bytes && { bytes, mime: "image/png", ext: "png" };
  }
  if (file.length >= 20 && file.toString("latin1", 0, 4) === "RIFF" && file.toString("latin1", 8, 12) === "WEBP") {
    const bytes = webp(file);
    return bytes && { bytes, mime: "image/webp", ext: "webp" };
  }
  return null;
}

/** The entries that are files in this person's own GreekMatch folder. */
export function ownPhotoPaths(userId: string, stored: unknown): string[] {
  if (!Array.isArray(stored)) return [];
  const folder = `greekmatch/${userId}/`;
  return stored.map(String).filter((p) => p.startsWith(folder) && !p.includes("..") && p.length > folder.length);
}

/**
 * Ten-minute links, in the same order as the person's own paths ("" where one
 * can't be made). Call it only for a person the database has let the viewer see.
 */
export async function signPhotos(userId: string, stored: unknown): Promise<string[]> {
  const paths = ownPhotoPaths(userId, stored);
  if (!paths.length) return [];
  const service = await createServiceClient();
  const { data, error } = await service.storage.from("photos").createSignedUrls(paths, 600);
  if (error) logError("greekmatch.photos", error);
  const links = new Map((data ?? []).map((row) => [row.path, row.error ? "" : row.signedUrl]));
  return paths.map((p) => links.get(p) ?? "");
}
