import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { reencodePhoto } from "@/app/api/greekmatch/photo-files";

const blank = (width = 40, height = 20) => sharp({ create: { width, height, channels: 3, background: "#336699" } });
const tagged = () => blank().withExif({ IFD0: { Copyright: "GPS-SECRET" }, IFD3: { GPSLatitudeRef: "N" } });

describe("a GreekMatch photo before it is stored", () => {
  it.each(["jpeg", "png", "webp"] as const)("is drawn again as a plain JPEG (from %s)", async (format) => {
    const file = await tagged()[format]().toBuffer();
    const out = (await reencodePhoto(file))!;
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("jpeg");
    expect([meta.exif, meta.xmp, meta.iptc]).toEqual([undefined, undefined, undefined]);
    expect(out.toString("latin1")).not.toContain("GPS-SECRET");
  });

  it("is turned the right way up, since the note saying so is gone", async () => {
    const sideways = await blank().withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const meta = await sharp((await reencodePhoto(sideways))!).metadata();
    expect([meta.width, meta.height, meta.orientation]).toEqual([20, 40, undefined]);
  });

  it("loses anything tucked in after the picture", async () => {
    const file = Buffer.concat([await blank().jpeg().toBuffer(), Buffer.from("GPS-SECRET")]);
    expect((await reencodePhoto(file))!.toString("latin1")).not.toContain("GPS-SECRET");
  });

  it("is made no larger than it needs to be", async () => {
    const meta = await sharp((await reencodePhoto(await blank(3000, 1500).jpeg().toBuffer()))!).metadata();
    expect([meta.width, meta.height]).toEqual([2048, 1024]);
  });

  it.each([
    ["something that is not a picture", Buffer.from("<html></html>")],
    ["a drawing that can carry code", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>')],
    ["a GIF", Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64")],
    ["a cut-off JPEG", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16])],
    ["an empty file", Buffer.alloc(0)],
  ])("is refused: %s", async (_what, file) => {
    expect(await reencodePhoto(file)).toBeNull();
  });
});
