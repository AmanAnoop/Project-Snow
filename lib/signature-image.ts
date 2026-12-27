import { crc32, inflateSync } from "node:zlib";

/**
 * Whether a signature is a whole PNG with something drawn on it. Server only.
 * The signature pad always saves a PNG, so nothing else is taken. It reads the
 * entire file: every part and its checksum, all the pixels, and the end marker.
 */
const PREFIX = "data:image/png;base64,";
const START = Buffer.from("\x89PNG\r\n\x1a\n", "latin1");
/** Color type → values per pixel. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** Far more than a signature pad on any screen; stops a tiny file from unpacking into a huge one. */
const MAX_SIDE = 8_192;
const MAX_PIXEL_BYTES = 32 * 1024 * 1024;

export function isWholeSignature(value: string): boolean {
  if (!value.startsWith(PREFIX)) return false;
  const base64 = value.slice(PREFIX.length);
  const file = Buffer.from(base64, "base64");
  // Node skips characters that aren't base64, so what it read has to give the same text back.
  if (file.toString("base64") !== base64 || !file.subarray(0, 8).equals(START)) return false;

  let at = 8;
  let header: Buffer | null = null;
  let ended = false;
  const pixels: Buffer[] = [];
  while (at < file.length) {
    if (ended || at + 12 > file.length) return false;
    const length = file.readUInt32BE(at);
    const end = at + 12 + length;
    if (end > file.length) return false;
    const type = file.toString("latin1", at + 4, at + 8);
    if (crc32(file.subarray(at + 4, end - 4)) !== file.readUInt32BE(end - 4)) return false;
    const content = file.subarray(at + 8, end - 4);
    if (!header) {
      if (type !== "IHDR" || length !== 13) return false;
      header = content;
    } else if (type === "IDAT") pixels.push(content);
    else if (type === "IEND") ended = true;
    at = end;
  }
  if (!header || !ended || pixels.length === 0) return false;

  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const channels = CHANNELS[header[9]];
  // A canvas saves 8 bits a value, without interlacing.
  if (!width || !height || width > MAX_SIDE || height > MAX_SIDE || header[8] !== 8 || !channels || header[12] !== 0) return false;
  const row = 1 + width * channels;
  const expected = row * height;
  if (expected > MAX_PIXEL_BYTES) return false;

  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(pixels), { maxOutputLength: expected });
  } catch {
    return false;
  }
  if (raw.length !== expected) return false;
  // An untouched pad is transparent everywhere: only zeros after each row's first byte.
  let drawn = false;
  for (let i = 0; i < raw.length; i += 1) {
    if (i % row !== 0) drawn ||= raw[i] !== 0;
    else if (raw[i] > 4) return false; // Not a way PNG stores a row.
  }
  return drawn;
}
