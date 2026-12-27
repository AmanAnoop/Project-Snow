"use client";

import toast from "react-hot-toast";

/**
 * Save something through an API route with one consistent result:
 * a success toast, or an error toast that shows the server's own reason
 * (`{ error }`) instead of a generic "Failed". Network errors are caught.
 *
 *   const r = await mutate("/api/tasks", { method: "PATCH", body: { id, status } }, { success: "Task updated" });
 *   if (r.ok) setTasks(...);
 */
export type MutateResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number; /** What the server answered, if it answered. */ data?: unknown };

export function errorFromBody(body: unknown, fallback: string): string {
  if (body && typeof body === "object") {
    const b = body as { error?: unknown; message?: unknown };
    if (typeof b.error === "string" && b.error.trim()) return b.error;
    if (typeof b.message === "string" && b.message.trim()) return b.message;
  }
  return fallback;
}

export async function mutate<T = unknown>(
  url: string,
  init: { method?: "POST" | "PATCH" | "PUT" | "DELETE"; body?: unknown } = {},
  messages: { success?: string; failure?: string; silent?: boolean } = {},
): Promise<MutateResult<T>> {
  const failure = messages.failure ?? "Couldn't save. Try again.";
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? "POST",
      headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    const error = "Couldn't reach the server. Check your connection and try again.";
    if (!messages.silent) toast.error(error);
    return { ok: false, error, status: 0 };
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const error = errorFromBody(data, failure);
    if (!messages.silent) toast.error(error);
    return { ok: false, error, status: res.status, ...(data === null ? {} : { data }) };
  }
  if (messages.success && !messages.silent) toast.success(messages.success);
  return { ok: true, data: data as T };
}

/**
 * For existing `fetch` code: toast the server's reason from a failed
 * response, or `fallback` when it gave none (or the body was already read).
 */
export async function toastResponseError(res: Response, fallback: string): Promise<void> {
  let body: unknown = null;
  if (!res.bodyUsed) body = await res.json().catch(() => null);
  toast.error(errorFromBody(body, fallback));
}
