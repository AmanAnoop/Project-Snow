"use client";

import { useCallback } from "react";
import toast from "react-hot-toast";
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

/**
 * Stops alerts to this device: tells the server first, then the browser. With
 * `everywhere`, the server stops them on every device the person has. Says what
 * worked: `server` when the server removed them, `device` when nothing will
 * reach this one any more (either is enough for that). When the browser won't
 * say whether alerts are on, that counts as not stopped.
 */
async function stopAlerts(everywhere = false): Promise<{ server: boolean; device: boolean }> {
  let subscription: PushSubscription | null = null;
  let known = true;
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      subscription = reg ? await reg.pushManager.getSubscription() : null;
    } catch {
      known = false;
    }
  }
  if (!subscription && !everywhere) return { server: known, device: known };
  const res = await fetch("/api/push/subscribe", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(everywhere ? {} : { endpoint: subscription!.endpoint }),
  }).catch(() => null);
  const server = Boolean(res?.ok);
  if (everywhere && !server) return { server, device: false };
  // Unsubscribing ends the address even if the server didn't hear: alerts to it then fail.
  const ended = subscription ? await subscription.unsubscribe().catch(() => false) : true;
  return { server, device: server || ended };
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
 * Ends the session on this device only: the sign-out call would otherwise end
 * the person's sessions everywhere. When the server can't be reached the
 * sign-out call doesn't throw; it reports an error and keeps the session, so
 * the cookies are removed here, and the phone is signed out even with no connection.
 */
export async function endSession(): Promise<void> {
  const result = await createClient().auth.signOut({ scope: "local" }).catch((error: unknown) => ({ error }));
  if (!result?.error || typeof document === "undefined") return;
  for (const name of document.cookie.split(";").map((c) => c.split("=")[0].trim())) {
    if (SESSION_COOKIE.test(name)) document.cookie = `${name}=; Max-Age=0; path=/`;
  }
}

/** Everything this app kept on the device, except the look of the app. */
async function clearStoredData(): Promise<void> {
  clearDeviceStore(storage("localStorage"));
  clearDeviceStore(storage("sessionStorage"), []);
  await clearCaches();
}

/** Everything but the session itself; call before signing out. False when alerts may still come here. */
export async function clearThisDevice(): Promise<boolean> {
  const alerts = await stopAlerts();
  await clearStoredData();
  return alerts.device;
}

/**
 * The sign-out every button uses. Asks first when changes on this device haven't
 * reached the server, because signing out throws them away. Returns false when
 * the person is still signed in.
 *
 * With `everywhere`, it also ends the session and the alerts on their other
 * devices. Only the server can do that, so if it can't be reached nothing is
 * cleared here either, and it says so.
 */
export function useSignOut() {
  const confirm = useConfirm();
  return useCallback(async (next = "/login", options: { everywhere?: boolean } = {}): Promise<boolean> => {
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

    if (options.everywhere) {
      const alerts = await stopAlerts(true);
      if (!alerts.server) {
        toast.error("Your other devices weren't signed out, and neither was this one. Check your connection and try again.");
        return false;
      }
      const result = await createClient().auth.signOut({ scope: "global" }).catch((error: unknown) => ({ error }));
      if (result?.error) {
        toast.error("Alerts are off, but your devices weren't signed out. Try again.");
        return false;
      }
    } else {
      const alerts = await stopAlerts();
      if (!alerts.device) {
        const yes = await confirm({
          title: "Alerts may still come to this device",
          description: "We couldn't turn them off. Stay signed in and try again, or sign out and block TouseOS notifications in this device's settings.",
          confirmLabel: "Sign out anyway",
          cancelLabel: "Stay signed in",
          danger: true,
        });
        if (!yes) return false;
      }
    }
    await clearStoredData();
    if (!options.everywhere) await endSession();
    // A full page load, so nothing of this account stays in memory.
    window.location.assign(next);
    return true;
  }, [confirm]);
}
