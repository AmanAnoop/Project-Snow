"use client";

import { useCallback } from "react";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { createClient } from "@/lib/supabase/client";

/**
 * Signing out of this phone or computer (#283): the next person on a shared
 * device gets nothing of the last one's. Alerts stop, things kept on the
 * device for the account go, and the session ends.
 *
 * Kept: only the look of the app (light or dark, the menu open or shut, the
 * events view), which says nothing about anyone. Everything else in local
 * storage goes, whatever its name, so a new feature's data is never left behind.
 */
export const KEPT_ON_SIGN_OUT = ["touse-theme-v2", "touse.sidebar.more", "touse-events-view"] as const;

/** The only cache the service worker keeps: the offline page, which holds nothing private. */
export const SHELL_CACHE_PREFIX = "touse-shell-";

type Store = Pick<Storage, "key" | "length" | "getItem" | "removeItem">;

/**
 * Changes still waiting to reach the server, from any save queue on this device
 * (door check-ins and the like). A queue keeps each one under its own name, a
 * colon and the item's id, as JSON with an id, a label and when it was added.
 */
export function unsentChanges(store: Store | null): number {
  if (!store) return 0;
  let count = 0;
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (!key || !key.includes(":")) continue;
    try {
      const item = JSON.parse(store.getItem(key) ?? "") as Record<string, unknown> | null;
      if (item && typeof item.id === "string" && typeof item.label === "string" && typeof item.addedAt === "number" && key.endsWith(`:${item.id}`)) count += 1;
    } catch {
      /* not a queued change */
    }
  }
  return count;
}

/** Removes everything this app kept in a store except the look of the app. */
export function clearDeviceStore(store: Store | null, keep: readonly string[] = KEPT_ON_SIGN_OUT): void {
  if (!store) return;
  const doomed: string[] = [];
  for (let i = 0; i < store.length; i += 1) {
    const key = store.key(i);
    if (key && !keep.includes(key)) doomed.push(key);
  }
  for (const key of doomed) store.removeItem(key);
}

function storage(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    return typeof window === "undefined" ? null : window[kind];
  } catch {
    return null;
  }
}

/** Stops alerts to this device: tells the server first, then the browser. */
async function stopAlertsHere(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    const subscription = reg ? await reg.pushManager.getSubscription() : null;
    if (!subscription) return;
    await fetch("/api/push/subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    }).catch(() => null);
    // Unsubscribing ends the address even if the server didn't hear: alerts to it then fail.
    await subscription.unsubscribe().catch(() => false);
  } catch {
    /* alerts weren't set up here */
  }
}

async function clearCaches(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => !n.startsWith(SHELL_CACHE_PREFIX)).map((n) => caches.delete(n)));
  } catch {
    /* nothing to clear */
  }
}

/** The browser keeps the session in cookies named like `sb-<project>-auth-token`, sometimes split into parts. */
export const SESSION_COOKIE = /^sb-.+-auth-token(\.\d+)?$/;

/**
 * Ends the session. When the server can't be reached the sign-out call doesn't
 * throw; it reports an error and keeps the session, so the cookies are removed
 * here, and the phone is signed out even with no connection.
 */
export async function endSession(): Promise<void> {
  const result = await createClient().auth.signOut().catch((error: unknown) => ({ error }));
  if (!result?.error || typeof document === "undefined") return;
  for (const name of document.cookie.split(";").map((c) => c.split("=")[0].trim())) {
    if (SESSION_COOKIE.test(name)) document.cookie = `${name}=; Max-Age=0; path=/`;
  }
}

/** Everything but the session itself; call before signing out. */
export async function clearThisDevice(): Promise<void> {
  await stopAlertsHere();
  clearDeviceStore(storage("localStorage"));
  clearDeviceStore(storage("sessionStorage"), []);
  await clearCaches();
}

/**
 * The sign-out every button uses. Asks first when changes on this device haven't
 * reached the server, because signing out throws them away. Returns false when
 * the person chose to stay.
 */
export function useSignOut() {
  const confirm = useConfirm();
  return useCallback(async (next = "/login"): Promise<boolean> => {
    const waiting = unsentChanges(storage("localStorage"));
    if (waiting > 0) {
      const yes = await confirm({
        title: `${waiting} ${waiting === 1 ? "change hasn't" : "changes haven't"} reached the server`,
        description: "Signing out removes them from this device. Stay signed in until you're back online to keep them.",
        confirmLabel: "Sign out and lose them",
        cancelLabel: "Stay signed in",
        danger: true,
      });
      if (!yes) return false;
    }
    await clearThisDevice();
    await endSession();
    // A full page load, so nothing of this account stays in memory.
    window.location.assign(next);
    return true;
  }, [confirm]);
}
