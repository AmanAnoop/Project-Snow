"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export type SaveState = "idle" | "saving" | "saved" | "failed";

/** A small, honest word next to the thing being edited. "Saved" only after the server said so. */
export function SavedMark({ state, error, onRetry, className }: { state: SaveState; error?: string | null; onRetry?: () => void; className?: string }) {
  return (
    <span className={cn("inline-flex min-h-5 flex-wrap items-center gap-x-2 text-xs", className)}>
      <span role="status" className={cn("inline-flex items-center gap-1", state === "failed" ? "text-error" : "text-muted")}>
        {state === "saving" && "Saving…"}
        {state === "saved" && <><Check size={12} aria-hidden />Saved</>}
        {state === "failed" && (error ?? "Not saved")}
      </span>
      {state === "failed" && onRetry && (
        <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-4">Try again</button>
      )}
    </span>
  );
}

export interface SavedValue<T> {
  /** What to show now. */
  value: T;
  /** Changes the screen at once, then saves. */
  set: (next: T) => void;
  state: SaveState;
  error: string | null;
  /** Saves the last change that failed once more. */
  retry: () => void;
}

/**
 * Edit the thing itself: the screen changes on the tap, then it saves. If the
 * save fails it goes back to the last saved value and says why.
 *
 *   const title = useSavedValue(event.title, async (next) => {
 *     const r = await mutate(`/api/events/${id}`, { method: "PATCH", body: { title: next } }, { silent: true });
 *     if (!r.ok) return r.error;
 *   });
 *   <input value={draft} onBlur={() => title.set(draft)} /> <SavedMark state={title.state} error={title.error} onRetry={title.retry} />
 *
 * Saves go one at a time and only the newest waits, so an old answer can never
 * overwrite a newer one. For typing, call `set` when the person leaves the field.
 * Editing a different record? Give the component a different `key`.
 */
export function useSavedValue<T>(saved: T, save: (next: T) => void | string | undefined | Promise<void | string | undefined>): SavedValue<T> {
  const [value, setValue] = React.useState(saved);
  const [state, setState] = React.useState<SaveState>("idle");
  const [error, setError] = React.useState<string | null>(null);
  const confirmed = React.useRef(saved);
  const waiting = React.useRef<{ next: T } | null>(null);
  const failed = React.useRef<{ next: T } | null>(null);
  const running = React.useRef(false);
  const saveRef = React.useRef(save);
  React.useEffect(() => { saveRef.current = save; });

  // Someone else changed it, or the page loaded it again. Compared by content,
  // so a list written inline does not count as new on every draw.
  const savedRef = React.useRef(saved);
  savedRef.current = saved;
  const content = JSON.stringify(saved);
  React.useEffect(() => {
    confirmed.current = savedRef.current;
    if (!running.current) setValue(savedRef.current);
  }, [content]);

  const set = React.useCallback((next: T) => {
    waiting.current = { next };
    failed.current = null;
    setValue(next);
    setError(null);
    setState("saving");
    if (running.current) return;
    running.current = true;
    void (async () => {
      let reason: string | void | undefined;
      while (waiting.current) {
        const attempt: { next: T } = waiting.current;
        waiting.current = null;
        try {
          reason = await saveRef.current(attempt.next);
        } catch (err) {
          console.error("[save]", err);
          reason = "Couldn't save. Try again.";
        }
        if (reason) failed.current = attempt;
        else confirmed.current = attempt.next;
      }
      running.current = false;
      if (reason) {
        setValue(confirmed.current);
        setError(reason);
        setState("failed");
      } else {
        failed.current = null;
        setState("saved");
      }
    })();
  }, []);

  const retry = React.useCallback(() => {
    if (failed.current) set(failed.current.next);
  }, [set]);

  return { value, set, state, error, retry };
}
