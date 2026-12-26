"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { useConfirm } from "./confirm-dialog";
import { SaveQueue, type QueuedSave, type SaveQueueOptions } from "./save-queue";

export interface SaveQueueHandle<P> {
  items: QueuedSave<P>[];
  sending: boolean;
  /** Returns the change's id, which is also its `client_key`. */
  add: (label: string, payload: P) => string;
  retry: () => void;
  discard: (id: string) => void;
}

/**
 * For work that must survive a bad connection, such as a door or a rush table.
 * It sends only while a page that uses it is open, and carries on next time.
 *
 *   const queue = useSaveQueue<{ guestId: string }>({
 *     storageKey: `door:${userId}:${orgId}:${eventId}`,
 *     send: (item) => mutate("/api/party/check-in", { body: { ...item.payload, client_key: item.id } }, { silent: true }),
 *   });
 *   queue.add("Check in Sam Lee", { guestId });
 *   <NotSaved queue={queue} />
 */
export function useSaveQueue<P>({ send, storageKey }: SaveQueueOptions<P>): SaveQueueHandle<P> {
  const sendRef = React.useRef(send);
  React.useEffect(() => { sendRef.current = send; });
  const queue = React.useMemo(
    () => new SaveQueue<P>({ send: (item) => sendRef.current(item), storageKey }, browserStore()),
    [storageKey],
  );
  const { items, sending, atRisk } = React.useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);

  React.useEffect(() => {
    queue.start();
    const online = () => queue.retryWaiting();
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("online", online);
      queue.stop();
    };
  }, [queue]);

  React.useEffect(() => {
    if (!atRisk) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [atRisk]);

  return React.useMemo(() => ({
    items,
    sending,
    add: (label: string, payload: P) => queue.add(label, payload),
    retry: () => queue.retry(),
    discard: (id: string) => queue.discard(id),
  }), [queue, items, sending]);
}

function browserStore(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Shows what has not reached the server. Draws nothing when everything has. */
export function NotSaved<P>({ queue, className }: { queue: SaveQueueHandle<P>; className?: string }) {
  const confirm = useConfirm();
  const { items, sending } = queue;
  if (items.length === 0) return null;
  const refused = items.filter((item) => item.refused).length;

  async function discard(item: QueuedSave<P>) {
    const yes = await confirm({ title: "Throw this change away?", description: `"${item.label}" will not be saved.`, confirmLabel: "Throw away", cancelLabel: "Keep it", danger: true });
    if (yes) queue.discard(item.id);
  }

  return (
    <section aria-label="Not saved yet" className={cn("rounded-card border border-border bg-bg-raised px-4 py-2", className)}>
      <div className="flex items-center justify-between gap-3">
        <p role="status" className="text-sm font-medium text-foreground">
          {items.length === 1 ? "1 change not saved yet" : `${items.length} changes not saved yet`}
        </p>
        <button type="button" disabled={sending} onClick={queue.retry} className="inline-flex min-h-11 shrink-0 items-center text-[13px] font-medium text-foreground underline underline-offset-4 disabled:no-underline disabled:opacity-60">
          {sending ? "Sending…" : "Try now"}
        </button>
      </div>
      {refused === 0 && <p className="pb-2 text-xs text-muted">They send by themselves when the connection is back.</p>}
      <ul className="m-0 list-none p-0">
        {items.map((item) => (
          <li key={item.id} className="flex min-h-11 items-center justify-between gap-3 border-t border-border py-1">
            <span className="min-w-0">
              <span className="block text-[13px] text-foreground">{item.label}</span>
              {item.refused && <span className="block text-xs text-error">{item.refused}</span>}
            </span>
            {item.refused && (
              <button type="button" onClick={() => void discard(item)} className="inline-flex min-h-11 shrink-0 items-center text-[13px] text-muted underline underline-offset-4">Throw away</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
