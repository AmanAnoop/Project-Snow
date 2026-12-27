import { describe, expect, it } from "vitest";
import { cleanImage } from "@/app/api/greekmatch/photo-files";

const bytes = (...parts: Array<string | number[]>) =>
  Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p))));
const segment = (marker: number, body: Buffer) =>
  bytes([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff], [...body]);
/** Exif with an orientation tag, then something standing in for a location. */
const exif = (orientation: number) =>
  bytes("Exif\0\0", "MM", [0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0], "GPS-SECRET");
const jpeg = (...extra: Buffer[]) =>
  bytes([0xff, 0xd8], [...segment(0xe0, bytes("JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0]))], ...extra.map((e) => [...e]),
    [...segment(0xdb, bytes([0, 1, 2, 3]))], [...segment(0xda, bytes([1, 1, 0, 0, 63, 0]))], [0x12, 0xff, 0x00, 0x34, 0xff, 0xd9]);
const pngChunk = (type: string, data = "") => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return bytes([...length], type, data, [0, 0, 0, 0]);
};
const riff = (id: string, data: Buffer) => {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(data.length);
  return bytes(id, [...length], [...data], data.length % 2 ? [0] : []);
};

describe("a GreekMatch photo before it is stored", () => {
  it("loses its location and comments from a JPEG but keeps which way up it is", () => {
    const clean = cleanImage(jpeg(segment(0xe1, exif(6)), segment(0xfe, bytes("home address"))))!;
    expect(clean.mime).toBe("image/jpeg");
    const text = clean.bytes.toString("latin1");
    expect(text).not.toContain("GPS-SECRET");
    expect(text).not.toContain("home address");
    expect(text).toContain("Exif");
    expect(clean.bytes.indexOf(Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]))).toBeGreaterThan(0);
    expect(clean.bytes.subarray(-6)).toEqual(Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd9]));
  });

  it("drops anything tucked in after the end of a JPEG", () => {
    const clean = cleanImage(bytes([...jpeg()], [...jpeg(segment(0xe1, exif(1)))]))!;
    expect(clean.bytes).toEqual(jpeg());
  });

  it("keeps a plain JPEG as it is", () => {
    expect(cleanImage(jpeg())!.bytes).toEqual(jpeg());
  });

  it("loses text and Exif chunks from a PNG", () => {
    const head = bytes([0x89], "PNG\r\n", [0x1a, 0x0a]);
    const file = bytes([...head], [...pngChunk("IHDR", "0123456789abc")], [...pngChunk("tEXt", "GPS-SECRET")],
      [...pngChunk("eXIf", "GPS-SECRET")], [...pngChunk("IDAT", "pixels")], [...pngChunk("IEND")], "GPS-SECRET");
    const clean = cleanImage(file)!;
    expect(clean.mime).toBe("image/png");
    expect(clean.bytes).toEqual(bytes([...head], [...pngChunk("IHDR", "0123456789abc")], [...pngChunk("IDAT", "pixels")], [...pngChunk("IEND")]));
  });

  it("loses Exif and XMP from a WebP and says so in its header", () => {
    const body = bytes("WEBP", [...riff("VP8X", bytes([0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]))], [...riff("VP8 ", bytes("pixels"))],
      [...riff("EXIF", bytes("GPS-SECRET"))], [...riff("XMP ", bytes("GPS-SECRET"))]);
    const clean = cleanImage(riff("RIFF", body))!;
    expect(clean.mime).toBe("image/webp");
    expect(clean.bytes).toEqual(riff("RIFF", bytes("WEBP", [...riff("VP8X", bytes([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))], [...riff("VP8 ", bytes("pixels"))])));
  });

  it.each([
    ["something that is not a picture", bytes("<svg onload=alert(1)>")],
    ["a cut-off JPEG", jpeg().subarray(0, 12)],
    ["a cut-off PNG", bytes([0x89], "PNG\r\n", [0x1a, 0x0a], [0, 0, 1, 0], "IHDR")],
    ["an empty file", Buffer.alloc(0)],
  ])("is refused: %s", (_what, file) => {
    expect(cleanImage(file)).toBeNull();
  });
});
