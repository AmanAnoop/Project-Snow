"use client";

/** The hosting service takes about 4.5 MB in one request, and the form around the photo needs a little. */
export const MOST_BYTES = 4 * 1024 * 1024;
const LONGEST_SIDE = 3000;
const SMALLEST_SIDE = 1200;

export const HEIC_HELP = "This browser can't open iPhone HEIC photos. Upload it from the iPhone, or on the iPhone open Settings, Camera, Formats and choose Most Compatible.";
const TOO_LARGE = "Over 4 MB, and this browser couldn't make it smaller";

export function isHeic(file: { type: string; name: string }): boolean {
  return /^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
}

/** The photo as a JPEG whose longest side is at most this. Turned the right way up, and without any details. */
async function redraw(picture: ImageBitmap, side: number): Promise<Blob | null> {
  const scale = Math.min(1, side / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
}

/**
 * Makes a photo ready to send: an iPhone's HEIC becomes a JPEG, and one that is
 * too large is made smaller. Anything else goes as it is. Throws an Error with
 * a sentence for people when this browser can't.
 */
export async function preparePhoto(file: File): Promise<File> {
  const heic = isHeic(file);
  if (!heic && file.size <= MOST_BYTES) return file;
  // Redrawing would stop an animation.
  if (file.type === "image/gif") throw new Error(TOO_LARGE);

  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(heic ? HEIC_HELP : TOO_LARGE);
  }
  try {
    for (let side = LONGEST_SIDE; side >= SMALLEST_SIDE; side = Math.round(side * 0.75)) {
      const smaller = await redraw(picture, side);
      if (!smaller) break;
      if (smaller.size <= MOST_BYTES) return new File([smaller], `${file.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`, { type: "image/jpeg" });
    }
    throw new Error(TOO_LARGE);
  } finally {
    picture.close();
  }
}
