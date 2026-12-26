/**
 * The last roster import this officer made on this device, so "Undo last
 * import" survives leaving the page. It is kept per person and per chapter:
 * two officers sharing a computer are never offered each other's import. The
 * server allows an undo for 7 days and still checks every undo itself; this
 * only remembers which import to offer.
 */
export const UNDO_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

export interface LastImport {
  batchId: string;
  /** When it was made. */
  at: string;
  /** How many people it put on the roster. */
  added: number;
}

const key = (userId: string, orgId: string) => `touse.roster.lastImport.${userId}.${orgId}`;

interface Store {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

function store(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readLastImport(userId: string, orgId: string, now: Date = new Date(), s: Store | null = store()): LastImport | null {
  if (!s) return null;
  try {
    const raw = s.getItem(key(userId, orgId));
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<Record<keyof LastImport, unknown>>;
    const at = typeof saved.at === "string" ? Date.parse(saved.at) : NaN;
    if (typeof saved.batchId !== "string" || typeof saved.added !== "number" || Number.isNaN(at) || now.getTime() - at > UNDO_DAYS * DAY) {
      s.removeItem(key(userId, orgId));
      return null;
    }
    return { batchId: saved.batchId, at: String(saved.at), added: saved.added };
  } catch {
    return null;
  }
}

export function saveLastImport(userId: string, orgId: string, made: LastImport, s: Store | null = store()) {
  try {
    s?.setItem(key(userId, orgId), JSON.stringify(made));
  } catch {
    /* Without storage, undo is still offered until the page is left. */
  }
}

/** Forgets this import. A newer one, made in another tab, stays. */
export function clearLastImport(userId: string, orgId: string, batchId: string, s: Store | null = store()) {
  if (readLastImport(userId, orgId, new Date(), s)?.batchId !== batchId) return;
  try {
    s?.removeItem(key(userId, orgId));
  } catch {
    /* Nothing to clear. */
  }
}

/** Says which import an undo is about, before anything is taken back. */
export function describeImport(made: LastImport, timeZone?: string): string {
  const when = new Date(made.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone });
  return `Your import from ${when} added ${made.added} ${made.added === 1 ? "person" : "people"}. This takes them back off the roster. Anyone who already joined or was edited stays.`;
}
