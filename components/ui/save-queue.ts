/**
 * Holds changes that have not reached the server yet and sends them in order.
 * Nothing here says "saved": a change leaves the list only when the server
 * took it, or when the person throws it away.
 */

export interface QueuedSave<P> {
  /** Send this as `client_key`, so a repeat is ignored. */
  id: string;
  /** What the person did: "Check in Sam Lee". */
  label: string;
  payload: P;
  addedAt: number;
  /** Set when the server refused it. It then waits for the person. */
  refused: string | null;
}

/** The same shape `mutate()` returns. Status 0 means the server was not reached. */
export type SendResult = { ok: true } | { ok: false; error: string; status: number };

export interface SaveQueueOptions<P> {
  /** Call `mutate(url, init, { silent: true })` with `client_key: item.id`. */
  send: (item: QueuedSave<P>) => Promise<SendResult>;
  /**
   * Where the list is kept on this device, so closing the page loses nothing.
   * Include the person's and the chapter's ids, so the next person on a shared
   * phone never sees or sends it. Keep labels and payloads short: ids and a
   * name, never a phone number, an address or a reason.
   */
  storageKey: string;
}

export interface QueueSnapshot<P> {
  items: QueuedSave<P>[];
  sending: boolean;
  /** This device would not keep the list, so closing the page would lose it. */
  atRisk: boolean;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** Worth sending again without asking: no connection, too busy, or a server fault. */
export function shouldWait(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

const FIRST_WAIT_MS = 2_000;
const LONGEST_WAIT_MS = 60_000;

export class SaveQueue<P> {
  private snapshot: QueueSnapshot<P> = { items: [], sending: false, atRisk: false };
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private wait = FIRST_WAIT_MS;
  private running = false;
  private again = false;
  private stopped = false;

  constructor(private options: SaveQueueOptions<P>, private store: Store | null = null) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): QueueSnapshot<P> => this.snapshot;

  /** Reads what an earlier visit left behind and starts sending. */
  start(): void {
    this.stopped = false;
    const known = new Set(this.snapshot.items.map((item) => item.id));
    const kept = this.readStore().filter((item) => !known.has(item.id));
    if (kept.length > 0) this.update({ items: [...kept, ...this.snapshot.items].sort((a, b) => a.addedAt - b.addedAt) });
    void this.flush();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  add(label: string, payload: P): string {
    const item: QueuedSave<P> = { id: crypto.randomUUID(), label, payload, addedAt: Date.now(), refused: null };
    this.write(item);
    this.update({ items: [...this.snapshot.items, item] });
    void this.flush();
    return item.id;
  }

  /** "Try now": also sends again what the server refused. */
  retry(): void {
    this.wait = FIRST_WAIT_MS;
    const items = this.snapshot.items.map((item) => (item.refused ? { ...item, refused: null } : item));
    items.forEach((item) => this.write(item));
    this.update({ items });
    void this.flush();
  }

  /** The connection is back: go now instead of waiting out the timer. */
  retryWaiting(): void {
    this.wait = FIRST_WAIT_MS;
    void this.flush();
  }

  discard(id: string): void {
    this.erase(id);
    const items = this.snapshot.items.filter((item) => item.id !== id);
    this.update(items.length === 0 ? { items, atRisk: false } : { items });
  }

  async flush(): Promise<void> {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.running = true;
    do {
      this.again = false;
      let item: QueuedSave<P> | undefined;
      while (!this.stopped && (item = this.snapshot.items.find((i) => !i.refused))) {
        this.update({ sending: true });
        const result = await this.trySend(item);
        if (result.ok) {
          this.wait = FIRST_WAIT_MS;
          this.discard(item.id);
          continue;
        }
        if (shouldWait(result.status)) {
          // Keep the order: nothing later goes before this one.
          if (!this.stopped) this.timer = setTimeout(() => void this.flush(), this.wait);
          this.wait = Math.min(this.wait * 2, LONGEST_WAIT_MS);
          break;
        }
        const refused = { ...item, refused: result.error };
        // Thrown away while it was being sent? Then it stays gone.
        if (this.snapshot.items.some((i) => i.id === refused.id)) {
          this.write(refused);
          this.update({ items: this.snapshot.items.map((i) => (i.id === refused.id ? refused : i)) });
        }
      }
    } while (this.again && !this.timer);
    this.running = false;
    this.update({ sending: false });
  }

  private async trySend(item: QueuedSave<P>): Promise<SendResult> {
    try {
      return await this.options.send(item);
    } catch (err) {
      console.error("[save-queue]", err);
      return { ok: false, status: 0, error: "Couldn't reach the server." };
    }
  }

  private update(patch: Partial<QueueSnapshot<P>>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  // One entry per change, so two open tabs never overwrite each other's list.
  private entry(id: string): string {
    return `${this.options.storageKey}:${id}`;
  }

  private write(item: QueuedSave<P>): void {
    try {
      if (!this.store) throw new Error("no storage");
      this.store.setItem(this.entry(item.id), JSON.stringify(item));
    } catch {
      // Full or blocked. The change is still in memory.
      this.update({ atRisk: true });
    }
  }

  private erase(id: string): void {
    try {
      this.store?.removeItem(this.entry(id));
    } catch {
      // See write().
    }
  }

  private readStore(): QueuedSave<P>[] {
    if (!this.store) return [];
    const found: QueuedSave<P>[] = [];
    try {
      for (let i = 0; i < this.store.length; i++) {
        const key = this.store.key(i);
        if (!key) continue;
        // The item ID is a UUID. Everything before its separator is the namespace.
        const separator = key.lastIndexOf(":");
        if (separator < 0 || key.slice(0, separator) !== this.options.storageKey) continue;
        try {
          const item = JSON.parse(this.store.getItem(key) ?? "") as QueuedSave<P>;
          if (typeof item?.id === "string" && typeof item.label === "string" && this.entry(item.id) === key) {
            found.push(item);
          }
        } catch {
          // Not something this list wrote.
        }
      }
    } catch {
      return [];
    }
    return found;
  }
}
