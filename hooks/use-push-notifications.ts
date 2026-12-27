"use client";

import { useState, useCallback, useEffect } from "react";
import toast from "react-hot-toast";
import { createClient } from "@/lib/supabase/client";

export type PushPermission = "default" | "granted" | "denied" | "unsupported";

export function usePushNotifications() {
  const [supported, setSupported] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [permission, setPermission] = useState<PushPermission>("default");
  const [vapidConfigured, setVapidConfigured] = useState(false);

  const checkSupport = useCallback(() => {
    const ok = typeof window !== "undefined"
      && "serviceWorker" in navigator
      && "PushManager" in window
      && "Notification" in window;
    setSupported(ok);
    if (!ok) setPermission("unsupported");
    return ok;
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!checkSupport()) return;
    setVapidConfigured(Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY));
    setPermission(Notification.permission as PushPermission);

    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js")
        ?? await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const subscription = await reg.pushManager.getSubscription();
      // Alerts already on in this browser: tell the server they're for whoever is
      // signed in now, so a phone that changed hands stops getting the last person's.
      // They show as on only once the server says so.
      let on = false;
      if (subscription && Notification.permission === "granted") {
        const json = subscription.toJSON();
        if (json.endpoint && json.keys) {
          const res = await fetch("/api/push/subscribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
          }).catch(() => null);
          on = Boolean(res?.ok);
        }
      }
      setSubscribed(on);
    } catch {
      setSubscribed(false);
    }
  }, [checkSupport]);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  async function enablePush() {
    if (!checkSupport()) {
      toast.error("This browser can't show alerts. Try a different browser.");
      return false;
    }
    if (!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) {
      toast.error("Phone and browser alerts are not set up yet. Ask the TouseOS team to turn them on.");
      return false;
    }
    setLoading(true);
    try {
      const perm = await Notification.requestPermission();
      setPermission(perm as PushPermission);
      if (perm !== "granted") {
        toast.error("Alerts are blocked. Turn on notifications for TouseOS in your settings.");
        setLoading(false);
        return false;
      }

      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;

      let subscription = await reg.pushManager.getSubscription();
      if (!subscription) {
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!),
        });
      }

      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();

      const json = subscription.toJSON();
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      });
      if (!res.ok) throw new Error("Failed to save subscription");

      if (user) {
        await supabase.from("profiles").update({ notification_push: true }).eq("id", user.id);
      }
      setSubscribed(true);
      toast.success("Alerts are on for this device");
      setLoading(false);
      return true;
    } catch {
      toast.error("Alerts could not be turned on. Try again.");
      setLoading(false);
      return false;
    }
  }

  async function disablePush() {
    setLoading(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const subscription = reg ? await reg.pushManager.getSubscription() : null;

      if (subscription) {
        const endpoint = subscription.endpoint;
        await subscription.unsubscribe();
        await fetch("/api/push/subscribe", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint }),
        });
      }

      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        await supabase.from("profiles").update({ notification_push: false }).eq("id", user.id);
      }

      setSubscribed(false);
      toast.success("Push notifications disabled");
      setLoading(false);
      return true;
    } catch {
      toast.error("Alerts could not be turned off. Try again.");
      setLoading(false);
      return false;
    }
  }

  return {
    supported,
    subscribed,
    loading,
    permission,
    vapidConfigured,
    checkSupport,
    refreshStatus,
    enablePush,
    disablePush,
  };
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}
