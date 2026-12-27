// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HEIC_HELP, MOST_BYTES, preparePhoto } from "@/lib/client/prepare-photo";
import { withoutPhotoDetails } from "@/lib/photo-details";

const bytes = (...parts: Array<number[] | string | Uint8Array>) => Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : [...p])));
const segment = (marker: number, body: Uint8Array) => bytes([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255], body);
/** Details as a phone writes them: which way is up, and where it was taken. */
const exif = (orientation: number, little = false) => {
  const n = (value: number, size: number) => { const b = Array.from({ length: size }, (_, i) => (value >> (8 * (size - 1 - i))) & 255); return little ? b.reverse() : b; };
  return segment(0xe1, bytes("Exif\0\0", little ? "II" : "MM", n(42, 2), n(8, 4), n(2, 2),
    n(0x0112, 2), n(3, 2), n(1, 4), n(orientation, 2), n(0, 2), n(0x8825, 2), n(4, 2), n(1, 4), n(38, 4), n(0, 4), "GPS 41.8781 -87.6298"));
};
const SCAN = bytes([0xff, 0xda, 0, 4, 1, 2, 9, 8, 0xff, 0, 7, 0xff, 0xd9]);
const jpeg = (...segments: Uint8Array[]) => bytes([0xff, 0xd8], segment(0xe0, bytes("JFIF\0")), ...segments, segment(0xdb, bytes([1, 2, 3])), SCAN);
const text = (b: Uint8Array) => String.fromCharCode(...b);

describe("a stored photo", () => {
  it.each([[6, false], [3, true]])("says which way is up (%i) but not where it was taken", (orientation, little) => {
    const clean = withoutPhotoDetails(jpeg(exif(orientation, little), segment(0xe1, bytes("http://ns.adobe.com/xap/1.0/\0<GPS>")), segment(0xed, bytes("Photoshop 3.0\0City")), segment(0xfe, bytes("a comment"))));
    expect(text(clean!)).not.toMatch(/GPS|41\.8781|City|comment/);
    expect(clean).toEqual(jpeg(segment(0xe1, bytes("Exif\0\0MM", [0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]))));
  });
  it("keeps its picture and colors exactly", () => {
    const color = segment(0xe2, bytes("ICC_PROFILE\0x"));
    expect(withoutPhotoDetails(jpeg(color))).toEqual(jpeg(color));
    expect(text(withoutPhotoDetails(jpeg(exif(1), color))!)).toContain("ICC_PROFILE");
  });
  it("drops the second picture some phones add after the first, with its own details", () => {
    const clean = withoutPhotoDetails(bytes(jpeg(exif(1), segment(0xe2, bytes("MPF\0x"))), jpeg(exif(6))));
    expect(text(clean!)).not.toMatch(/GPS|MPF/);
    expect(clean!.slice(-2)).toEqual(bytes([0xff, 0xd9]));
  });
  describe("that loads in several passes (progressive)", () => {
    const scan = (...data: number[]) => bytes([0xff, 0xda, 0, 4, 1, 2], data);
    // FF 00 and restart marks belong to the picture. Tables may come between two passes.
    const one = scan(9, 0xff, 0, 8, 0xff, 0xd3, 7), two = scan(5, 5), three = scan(6, 0xff, 0, 6), table = segment(0xc4, bytes([4, 4, 4]));
    const whole = (between: Uint8Array[], head: Uint8Array[] = []) => bytes([0xff, 0xd8], segment(0xe0, bytes("JFIF\0")), ...head, segment(0xc2, bytes([1, 1])), one, ...between, two, table, three, [0xff, 0xd9]);
    it("loses details between the passes, and keeps every pass and table", () => {
      const clean = withoutPhotoDetails(whole([exif(6), segment(0xfe, bytes("GPS note")), segment(0xe1, bytes("http://ns.adobe.com/xap/1.0/\0<GPS>")), segment(0xed, bytes("City"))], [exif(6)]))!;
      expect(text(clean)).not.toMatch(/GPS|City|41\.8781|adobe/);
      expect(clean).toEqual(whole([], [segment(0xe1, bytes("Exif\0\0MM", [0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]))]));
    });
    it("is the same, byte for byte, when there was nothing to take out", () => {
      expect(withoutPhotoDetails(whole([table]))).toEqual(whole([table]));
    });
    it("is refused when a part between the passes can't be read", () => {
      expect(withoutPhotoDetails(bytes([0xff, 0xd8], one, [0xff, 0xe1, 0xff, 0xff, 1, 2]))).toBeNull();
      expect(withoutPhotoDetails(bytes([0xff, 0xd8], one, two))).toBeNull();
      // A second picture's start inside the first isn't something a clean file has.
      expect(withoutPhotoDetails(bytes([0xff, 0xd8], one, [0xff, 0xd8], two, [0xff, 0xd9]))).toBeNull();
    });
  });
  it("is left alone when it isn't a JPEG, and refused when it is a broken one", () => {
    const png = bytes([0x89], "PNG");
    expect(withoutPhotoDetails(png)).toEqual(png);
    for (const broken of [bytes([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1]), bytes([0xff, 0xd8, 1, 2, 3, 4]), jpeg().slice(0, 12)]) expect(withoutPhotoDetails(broken)).toBeNull();
  });
});

describe("a photo from a phone", () => {
  const photo = (name: string, type: string, size: number) => { const f = new File(["x"], name, { type }); Object.defineProperty(f, "size", { value: size }); return f; };
  let drawn: Array<[number, number]>;
  /** What each redraw weighs, in turn. */
  let weights: number[];
  let opens: boolean;
  beforeEach(() => {
    drawn = []; weights = [1000]; opens = true;
    vi.stubGlobal("createImageBitmap", vi.fn(async () => { if (!opens) throw new Error("can't decode"); return { width: 8064, height: 6048, close: () => {} }; }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: (_i: unknown, _x: number, _y: number, w: number, h: number) => { drawn.push([w, h]); } } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => { const b = new Blob(["x"], { type: "image/jpeg" }); Object.defineProperty(b, "size", { value: weights.length > 1 ? weights.shift() : weights[0] }); done(b); });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it.each([["IMG_1.HEIC", "image/heic"], ["IMG_1.heif", "image/heif"], ["IMG_1.HEIC", ""]])("in Apple's format (%s, %j) becomes a JPEG in one step", async (name, type) => {
    const ready = await preparePhoto(photo(name, type, 2_000_000));
    expect([ready.name, ready.type]).toEqual(["IMG_1.jpg", "image/jpeg"]);
    expect(drawn).toEqual([[3000, 2250]]);
  });
  it("in Apple's format says what to change when this browser can't open it", async () => {
    opens = false;
    await expect(preparePhoto(photo("IMG_1.HEIC", "image/heic", 2_000_000))).rejects.toThrow(HEIC_HELP);
    expect(HEIC_HELP).toContain("Most Compatible");
  });
  it("that is small enough is sent as it is", async () => {
    const small = photo("a.jpg", "image/jpeg", MOST_BYTES);
    expect(await preparePhoto(small)).toBe(small);
    expect(drawn).toEqual([]);
  });
  it("that is too large is made smaller until it fits", async () => {
    weights = [MOST_BYTES + 1, MOST_BYTES + 1, 900];
    expect((await preparePhoto(photo("a.jpg", "image/jpeg", 9_000_000))).name).toBe("a.jpg");
    expect(drawn.map(([w]) => w)).toEqual([3000, 2250, 1688]);
  });
  it("that can't be made smaller says so", async () => {
    weights = [MOST_BYTES + 1];
    await expect(preparePhoto(photo("a.jpg", "image/jpeg", 9_000_000))).rejects.toThrow("Over 4 MB");
    opens = false;
    await expect(preparePhoto(photo("a.png", "image/png", 9_000_000))).rejects.toThrow("Over 4 MB");
    await expect(preparePhoto(photo("a.gif", "image/gif", 9_000_000))).rejects.toThrow("Over 4 MB");
  });
});
