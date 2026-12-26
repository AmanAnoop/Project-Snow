export type BoardPiece = { id: string; label: string };
export type BoardSlot = { id: string; label: string };

export type BoardSnapshot = {
  /** Increases with every committed board change. */
  revision: number;
  /** Omit unplaced pieces. Each slot holds at most one piece. */
  placements: Readonly<Record<string, string>>;
};

export type BoardMove = {
  pieceId: string;
  from: string | null;
  to: string | null;
};

export type BoardCommand = {
  move: BoardMove;
  expectedRevision: number;
  clientKey: string;
};

export type BoardSaveResult =
  | { status: "saved"; snapshot: BoardSnapshot }
  | { status: "conflict"; snapshot: BoardSnapshot }
  | { status: "failed"; message: string };

export function projectMove(snapshot: BoardSnapshot, move: BoardMove): BoardSnapshot | null {
  const { pieceId, from, to } = move;
  if ((Object.hasOwn(snapshot.placements, pieceId) ? snapshot.placements[pieceId] : null) !== from || from === to) {
    return null;
  }
  if (to !== null && Object.values(snapshot.placements).includes(to)) return null;

  if (to !== null) return { ...snapshot, placements: { ...snapshot.placements, [pieceId]: to } };

  const placements = { ...snapshot.placements };
  delete placements[pieceId];
  return { revision: snapshot.revision, placements };
}
