"use client";

import toast from "react-hot-toast";
import { aiErrorMessage, type AiErrorBody } from "@/lib/ai-errors";

/**
 * Call an AI endpoint. On any failure (HTTP error, network error, bad JSON)
 * shows an error toast and returns null, so no AI button fails silently.
 */
export async function aiFetch<T>(url: string, init: RequestInit): Promise<T | null> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    toast.error(aiErrorMessage(null, "Couldn't reach the server. Check your connection and try again."));
    return null;
  }
  const data = (await res.json().catch(() => null)) as (T & Partial<AiErrorBody>) | null;
  if (!res.ok || !data) {
    toast.error(aiErrorMessage(data));
    return null;
  }
  return data as T;
}
