"use client";

import { useCallback, useRef, useState } from "react";
import { isHeic } from "@/lib/client/prepare-photo";
import { refusalFor, type UploadKind } from "@/lib/upload-rules";

/** A photo, of any size, or an iPhone's own format. The largest still has to fit in the browser's memory. */
const canPrepare = (file: File) => file.size > 0 && file.size <= 60 * 1024 * 1024 && (isHeic(file) || ["image/jpeg", "image/png", "image/webp"].includes(file.type));

export interface UploadItem {
  id: string;
  name: string;
  /** Where it goes, in words: the album's name. */
  place: string;
  state: "waiting" | "sending" | "saved" | "refused" | "failed";
  progress: number;
  /** Why it was refused or failed. */
  reason: string | null;
}

interface Options<T> {
  kind: UploadKind;
  /** Changes a file into one that can be sent, such as an iPhone photo into a JPEG. The check comes after it. */
  prepare?: (file: File) => Promise<File>;
  /** Sends and saves one file where it was meant to go. Throws an Error with a sentence for people when it can't. */
  send: (file: File, target: T, onProgress: (percent: number) => void) => Promise<void>;
}

/**
 * Files being uploaded, one after another. Each is checked first, and one that
 * fails doesn't stop the rest. Each file keeps the place it was picked for, so
 * trying it again later never puts it somewhere else.
 */
export function useUploads<T>({ kind, prepare, send }: Options<T>) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const files = useRef(new Map<string, { file: File; target: T }>());
  const change = useCallback((id: string, next: Partial<UploadItem>) => setItems((all) => all.map((i) => (i.id === id ? { ...i, ...next } : i))), []);

  /** Sends one file. Answers with where it went, or null when it didn't. */
  async function run(id: string): Promise<T | null> {
    const kept = files.current.get(id);
    if (!kept) return null;
    const { file, target } = kept;
    change(id, { state: "sending", progress: 0, reason: null });
    try {
      const ready = prepare ? await prepare(file) : file;
      const refusal = refusalFor(ready, kind);
      if (refusal) throw new Error(refusal);
      await send(ready, target, (progress) => change(id, { progress }));
    } catch (err) {
      change(id, { state: "failed", reason: err instanceof Error && err.message ? err.message : "The upload didn't finish. Try again." });
      return null;
    }
    files.current.delete(id);
    change(id, { state: "saved", progress: 100 });
    return target;
  }

  async function add(chosen: File[], target: T, place: string): Promise<{ saved: number }> {
    // What `prepare` can change is checked after it.
    const added = chosen.map((file) => ({ file, reason: prepare && canPrepare(file) ? null : refusalFor(file, kind), id: crypto.randomUUID() }));
    for (const { id, file, reason } of added) if (!reason) files.current.set(id, { file, target });
    // What went well before makes room. What didn't stays until it is cleared.
    setItems((all) => [...all.filter((i) => i.state !== "saved"), ...added.map(({ id, file, reason }): UploadItem => ({ id, name: file.name, place, state: reason ? "refused" : "waiting", progress: 0, reason }))]);
    let saved = 0;
    for (const { id, reason } of added) if (!reason && (await run(id)) !== null) saved += 1;
    return { saved };
  }

  function clear() {
    files.current.clear();
    setItems([]);
  }

  return { items, add, retry: run, clear };
}
