import type { MetadataRoute } from "next";

/** Lets a phone add TouseOS to its home screen and open it full-screen, like an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "TouseOS",
    short_name: "TouseOS",
    description: "Roster, dues, events and messages for your chapter, in one place.",
    start_url: "/home",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0C0C10",
    theme_color: "#0C0C10",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
