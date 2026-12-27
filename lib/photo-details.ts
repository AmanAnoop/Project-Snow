/**
 * Takes out what a phone writes into a JPEG besides the picture: where and when
 * it was taken, the phone, comments, and the extra pictures some phones add.
 * Which way is up is kept. The picture itself isn't touched, so nothing is lost.
 */

const isText = (bytes: Uint8Array, at: number, text: string) => [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));

/** Which way is up, 1 to 8, from the details' first list of tags. 1 when it isn't there. */
function orientationIn(bytes: Uint8Array, start: number, end: number): number {
  const little = isText(bytes, start, "II");
  if (!little && !isText(bytes, start, "MM")) return 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, end - start);
  if (view.byteLength < 8) return 1;
  const list = view.getUint32(4, little);
  if (list + 2 > view.byteLength) return 1;
  const count = view.getUint16(list, little);
  for (let i = 0; i < count; i += 1) {
    const at = list + 2 + i * 12;
    if (at + 12 > view.byteLength) return 1;
    if (view.getUint16(at, little) === 0x0112) {
      const value = view.getUint16(at + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

/** The smallest details that say which way is up, and nothing else. */
const onlyOrientation = (value: number) => Uint8Array.from([
  0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0]);

/** The photo without those details. Another kind of file comes back as it is; null for a JPEG that can't be read. */
export function withoutPhotoDetails(bytes: Uint8Array): Uint8Array | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const head: Uint8Array[] = [];
  let orientation = 1;
  let at = 2;
  for (;;) {
    if (at + 4 > bytes.length || bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) { at += 1; continue; }
    const end = at + 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
    if (end > bytes.length || end < at + 4) return null;
    if (marker === 0xda) break;
    if (marker === 0xe1 && isText(bytes, at + 4, "Exif\0\0")) orientation = orientationIn(bytes, at + 10, end);
    // Kept: the format's own header, color, and everything that isn't a note about the photo.
    const keep = marker === 0xe0 || marker === 0xee || (marker === 0xe2 && isText(bytes, at + 4, "ICC_PROFILE\0")) || !((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe);
    if (keep) head.push(bytes.subarray(at, end));
    at = end;
  }
  // The picture ends at its first end mark. In between, FF is always followed by 00 or a restart mark, or starts another scan.
  let end = at + 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
  while (end + 1 < bytes.length && !(bytes[end] === 0xff && bytes[end + 1] === 0xd9)) end += 1;
  if (end + 1 >= bytes.length) return null;

  const up = orientation === 1 ? [] : [onlyOrientation(orientation)];
  // The format's own header comes first.
  const first = head[0]?.[1] === 0xe0 ? 1 : 0;
  const parts = [bytes.subarray(0, 2), ...head.slice(0, first), ...up, ...head.slice(first), bytes.subarray(at, end + 2)];
  const clean = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let place = 0;
  for (const part of parts) { clean.set(part, place); place += part.length; }
  return clean;
}
