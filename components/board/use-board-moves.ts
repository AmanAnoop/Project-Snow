"use client";

import { useRef, useState } from "react";
import { projectMove, type BoardCommand, type BoardMove, type BoardSaveResult, type BoardSnapshot } from "@/lib/board/moves";

export type SaveBoardMove = (command: BoardCommand) => Promise<BoardSaveResult>;
type History = { past: BoardMove[]; future: BoardMove[] };
type BoardState = BoardSnapshot & History;

const emptyHistory: History = { past: [], future: [] };
const initialState = (snapshot: BoardSnapshot): BoardState => ({ ...snapshot, ...emptyHistory });

export function useBoardMoves(snapshot: BoardSnapshot, save?: SaveBoardMove) {
  const [committed, setCommitted] = useState(() => initialState(snapshot));
  const [pending, setPending] = useState<BoardSnapshot>();
  const [notice, setNotice] = useState({ error: false, text: "" });
  const saving = useRef(false);
  const latest = snapshot.revision > committed.revision ? initialState(snapshot) : committed;
  const visible = pending && pending.revision === latest.revision ? pending : latest;

  async function submit(move: BoardMove, history: History) {
    if (!save || saving.current) return;
    const projected = projectMove(latest, move);
    if (!projected) return;

    saving.current = true;
    setPending(projected);
    setNotice({ error: false, text: "" });
    try {
      const result = await save({
        move,
        expectedRevision: latest.revision,
        clientKey: crypto.randomUUID(),
      });
      if (result.status === "saved") {
        setCommitted({ ...result.snapshot, ...history });
        setNotice({ error: false, text: "Saved." });
      } else if (result.status === "conflict") {
        setCommitted(initialState(result.snapshot));
        setNotice({ error: true, text: "The board changed. Check the new positions and try again." });
      } else {
        setNotice({ error: true, text: result.message });
      }
    } catch {
      setNotice({ error: true, text: "Couldn’t save the move. Try again." });
    } finally {
      saving.current = false;
      setPending(undefined);
    }
  }

  function move(pieceId: string, to: string | null) {
    const from = Object.hasOwn(latest.placements, pieceId) ? latest.placements[pieceId] : null;
    const change = { pieceId, from, to };
    return submit(change, { past: [...latest.past, change], future: [] });
  }

  function undo() {
    const previous = latest.past.at(-1);
    if (previous) {
      return submit({ pieceId: previous.pieceId, from: previous.to, to: previous.from }, {
        past: latest.past.slice(0, -1),
        future: [...latest.future, previous],
      });
    }
  }

  function redo() {
    const next = latest.future.at(-1);
    if (next) {
      return submit(next, { past: [...latest.past, next], future: latest.future.slice(0, -1) });
    }
  }

  return {
    placements: visible.placements,
    pending: Boolean(pending),
    canUndo: latest.past.length > 0,
    canRedo: latest.future.length > 0,
    notice,
    move,
    undo,
    redo,
  };
}
