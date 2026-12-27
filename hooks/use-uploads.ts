"use client";

import { useCallback, useRef, useState } from "react";
import { refusalFor, type UploadKind } from "@/lib/upload-rules";

export interface UploadItem {
  id: string;
  name: string;
  state: "waiting" | "sending" | "saved" | "refused" | "failed";
  progress: number;
  /** Why it was refused or failed. */
  reason: string | null;
}

interface Options {
  kind: UploadKind;
  /** Sends and saves one file. Throws an Error with a sentence for people when it can't. */
  send: (file: File, onProgress: (percent: number) => void) => Promise<void>;
}

/** Files being uploaded, one after another. Each is checked first, and one that fails doesn't stop the rest. */
export function useUploads({ kind, send }: Options) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const files = useRef(new Map<string, File>());
  const change = useCallback((id: string, next: Partial<UploadItem>) => setItems((all) => all.map((i) => (i.id === id ? { ...i, ...next } : i))), []);

  async function run(id: string): Promise<boolean> {
    const file = files.current.get(id);
    if (!file) return false;
    change(id, { state: "sending", progress: 0, reason: null });
    try {
      await send(file, (progress) => change(id, { progress }));
    } catch (err) {
      change(id, { state: "failed", reason: err instanceof Error && err.message ? err.message : "The upload didn't finish. Try again." });
      return false;
    }
    files.current.delete(id);
    change(id, { state: "saved", progress: 100 });
    return true;
  }

  async function add(chosen: File[]): Promise<{ saved: number }> {
    const added = chosen.map((file) => ({ file, reason: refusalFor(file, kind), id: crypto.randomUUID() }));
    for (const { id, file, reason } of added) if (!reason) files.current.set(id, file);
    // What went well before makes room. What didn't stays until it is cleared.
    setItems((all) => [...all.filter((i) => i.state !== "saved"), ...added.map(({ id, file, reason }): UploadItem => ({ id, name: file.name, state: reason ? "refused" : "waiting", progress: 0, reason }))]);
    let saved = 0;
    for (const { id, reason } of added) if (!reason && (await run(id))) saved += 1;
    return { saved };
  }

  function clear() {
    files.current.clear();
    setItems([]);
  }

  return { items, add, retry: run, clear };
}
