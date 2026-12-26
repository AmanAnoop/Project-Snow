/**
 * The last roster import on this device, so "Undo last import" survives
 * leaving the page. The server allows an undo for 7 days and still checks
 * every undo itself; this only remembers which import to offer.
 */
export const UNDO_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

const key = (orgId: string) => `touse.roster.lastImport.${orgId}`;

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

export function readLastImport(orgId: string, now: Date = new Date(), s: Store | null = store()): string | null {
  if (!s) return null;
  try {
    const raw = s.getItem(key(orgId));
    if (!raw) return null;
    const saved = JSON.parse(raw) as { batchId?: unknown; at?: unknown };
    const at = typeof saved.at === "string" ? Date.parse(saved.at) : NaN;
    if (typeof saved.batchId !== "string" || Number.isNaN(at) || now.getTime() - at > UNDO_DAYS * DAY) {
      s.removeItem(key(orgId));
      return null;
    }
    return saved.batchId;
  } catch {
    return null;
  }
}

export function saveLastImport(orgId: string, batchId: string, now: Date = new Date(), s: Store | null = store()) {
  try {
    s?.setItem(key(orgId), JSON.stringify({ batchId, at: now.toISOString() }));
  } catch {
    /* Without storage, undo is still offered until the page is left. */
  }
}

export function clearLastImport(orgId: string, s: Store | null = store()) {
  try {
    s?.removeItem(key(orgId));
  } catch {
    /* Nothing to clear. */
  }
}
