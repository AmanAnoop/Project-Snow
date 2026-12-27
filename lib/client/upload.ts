"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { errorFromBody } from "@/lib/client/mutate";

export type UploadResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** Sends a form and says how much has gone, from 0 to 100. `fetch` can't. */
export function sendWithProgress<T = unknown>(url: string, body: FormData, onProgress: (percent: number) => void, options: { method?: "POST" | "PUT"; headers?: Record<string, string> } = {}): Promise<UploadResult<T>> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open(options.method ?? "POST", url);
    for (const [name, value] of Object.entries(options.headers ?? {})) request.setRequestHeader(name, value);
    request.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress(Math.round((e.loaded / e.total) * 100)); };
    request.onerror = () => resolve({ ok: false, error: "The connection dropped. Try again." });
    request.onload = () => {
      let answer: unknown = null;
      try { answer = JSON.parse(request.responseText); } catch { /* Not every answer is ours. */ }
      if (request.status >= 200 && request.status < 300) return resolve({ ok: true, data: answer as T });
      const fallback = request.status === 413 ? "This file is too large to send. Choose a smaller copy." : "The upload didn't finish. Try again.";
      resolve({ ok: false, error: errorFromBody(answer, fallback) });
    };
    request.send(body);
  });
}

/** Sends a file straight to private storage, the way the storage library does, with progress. Never replaces a file. */
export async function uploadToStorage(supabase: SupabaseClient, bucket: string, path: string, file: File, onProgress: (percent: number) => void): Promise<UploadResult<{ path: string }>> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: "Couldn't start the upload. Try again." };
  const body = new FormData();
  body.append("cacheControl", "3600");
  body.append("", file);
  const sent = await sendWithProgress(data.signedUrl, body, onProgress, { method: "PUT", headers: { "x-upsert": "false" } });
  return sent.ok ? { ok: true, data: { path: data.path } } : { ok: false, error: "The upload didn't finish. Try again." };
}
