"use client";

import { useEffect } from "react";

/**
 * Registers the service worker on app load, so alerts are ready when someone
 * turns them on and the offline page is there when the connection drops. The
 * browser checks for a new version on every load and whenever the app comes
 * back to the front, so phones get it without clearing anything.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    let registration: ServiceWorkerRegistration | null = null;
    navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" })
      .then((reg) => { registration = reg; })
      .catch(() => {
        /* non-fatal: the app works without it */
      });
    const checkForUpdate = () => {
      if (document.visibilityState === "visible") registration?.update().catch(() => {});
    };
    document.addEventListener("visibilitychange", checkForUpdate);
    return () => document.removeEventListener("visibilitychange", checkForUpdate);
  }, []);

  return null;
}
