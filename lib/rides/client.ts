"use client";

/** Talks to the ride routes. Secrets go in the body, never in an address. */
export async function rideCall<T>(path: string, body: object): Promise<{ ok: true; data: T } | { ok: false; error: string; status: number; data: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await fetch(`/api/rides/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    return { ok: false, status: 0, error: "No connection. Check your signal and tap again.", data: {} };
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) return { ok: true, data: data as T };
  return { ok: false, status: res.status, error: typeof data.error === "string" ? data.error : "That didn't work. Tap again.", data };
}

/** 32 random bytes as 43 characters. This phone's key to its own ride. */
export function newRideSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

export interface RideDoor { token?: string; code?: string; eventId?: string }

/** The way in, from the part of the address after the #. */
export function doorFromHash(hash: string): RideDoor | null {
  const value = hash.replace(/^#/, "");
  if (/^[\w-]{43}$/.test(value)) return { token: value };
  const event = /^event=([0-9a-f-]{36})$/i.exec(value);
  return event ? { eventId: event[1] } : null;
}

/** Kept on this phone only. A private window may refuse, and then nothing is remembered. */
export function remember<T extends object>(key: string): { read: () => Partial<T>; write: (value: T | null) => void } {
  return {
    read: () => { try { return (JSON.parse(localStorage.getItem(key) ?? "{}") ?? {}) as Partial<T>; } catch { return {}; } },
    write: (value) => { try { if (value) localStorage.setItem(key, JSON.stringify(value)); else localStorage.removeItem(key); } catch { /* Not remembered. */ } },
  };
}
