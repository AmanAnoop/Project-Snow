"use client";

import { useState } from "react";
import Image from "next/image";

/** A small copy of a photo that fills its square. Loads when it is near the screen. Falls back to the photo itself when no small copy can be made. */
export function PhotoPreview({ src, alt, sizes }: { src: string; alt: string; sizes: string }) {
  const [failedFor, setFailedFor] = useState<string | null>(null);
  return <Image src={src} alt={alt} fill sizes={sizes} loading="lazy" className="object-cover" unoptimized={failedFor === src} onError={() => setFailedFor(src)} />;
}
