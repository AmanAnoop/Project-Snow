"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Skeleton } from "./feedback";

export interface LiveCountState {
  /** Null until the first answer. */
  count: number | null;
  /** False when the last try failed: the number may be old. */
  fresh: boolean;
  updatedAt: number | null;
  refresh: () => void;
}

export interface LiveCountOptions {
  /** Reads the number from the server. Throw when it fails. */
  load: () => Promise<number>;
  /**
   * Calls back when something changed, and returns a cleanup:
   * `(changed) => subscribeToChanges(supabase, "door", [{ event: "*", table: "event_checkins", filter, handler: changed }])`
   */
  subscribe?: (changed: () => void) => () => void;
  /** Asks again this often even if no change was heard. */
  everyMs?: number;
}

/**
 * One number, the same on every phone. The server does the counting: a change
 * only means "ask again", so phones never drift apart. To count something
 * else, give the component a different `key`.
 */
export function useLiveCount({ load, subscribe, everyMs = 30_000 }: LiveCountOptions): LiveCountState {
  const [state, setState] = React.useState<Omit<LiveCountState, "refresh">>({ count: null, fresh: true, updatedAt: null });
  const refs = React.useRef({ load, subscribe });
  React.useEffect(() => { refs.current = { load, subscribe }; });
  const refreshRef = React.useRef<() => void>(() => {});

  React.useEffect(() => {
    let stopped = false;
    let running = false;
    let again = false;
    async function refresh() {
      // One question at a time, so a slow old answer never lands last.
      if (running) { again = true; return; }
      running = true;
      do {
        again = false;
        try {
          const count = await refs.current.load();
          if (!stopped) setState({ count, fresh: true, updatedAt: Date.now() });
        } catch (err) {
          console.error("[live-count]", err);
          if (!stopped) setState((s) => ({ ...s, fresh: false }));
        }
      } while (again && !stopped);
      running = false;
    }
    refreshRef.current = () => void refresh();
    const ask = () => { if (document.visibilityState === "visible") void refresh(); };
    void refresh();
    const unsubscribe = refs.current.subscribe?.(() => void refresh());
    const timer = setInterval(ask, everyMs);
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("online", ask);
    return () => {
      stopped = true;
      unsubscribe?.();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
      window.removeEventListener("online", ask);
    };
  }, [everyMs]);

  const refresh = React.useCallback(() => refreshRef.current(), []);
  return { ...state, refresh };
}

export interface LiveCountProps {
  live: Pick<LiveCountState, "count" | "fresh" | "updatedAt">;
  /** "inside", "checked in", "raised" */
  label: string;
  /** The limit or goal, if there is one. */
  of?: number;
  format?: (n: number) => string;
  className?: string;
}

/** A big number that says so when it may be old. */
export function LiveCount({ live, label, of, format = (n) => n.toLocaleString("en-US"), className }: LiveCountProps) {
  const { count, fresh, updatedAt } = live;
  return (
    <div className={className}>
      <p className={cn("text-[56px] font-semibold leading-none tracking-tight tabular-nums", fresh ? "text-foreground" : "text-muted")}>
        {count === null ? (fresh ? <><span className="sr-only">Loading</span><Skeleton style={{ height: 56, width: 112 }} /></> : "–") : format(count)}
        {count !== null && of !== undefined && <span className="ml-2 text-xl font-medium text-muted">of {format(of)}</span>}
      </p>
      <p className="mt-1 text-sm text-muted">{label}</p>
      <p role="status" className="min-h-5 text-xs text-warning">
        {fresh ? "" : updatedAt === null ? "Couldn't load the count. Trying again." : `Not updating. Last count at ${new Date(updatedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.`}
      </p>
    </div>
  );
}
