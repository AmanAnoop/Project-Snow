"use client";

import { DndContext, DragOverlay, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { GripVertical } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { BoardPiece, BoardSlot, BoardSnapshot } from "@/lib/board/moves";
import { useBoardMoves, type SaveBoardMove } from "./use-board-moves";

const trayId = "tray";
const dropId = (slotId: string) => `slot:${slotId}`;
type Selection = { id: string; revision: number };

type SnapBoardProps = {
  label: string;
  pieces: readonly BoardPiece[];
  slots: readonly BoardSlot[];
  snapshot: BoardSnapshot;
  /** Omit for viewers without write access. */
  save?: SaveBoardMove;
  /** Visually identify a piece, for example with an avatar and name. */
  renderPiece?: (piece: BoardPiece) => ReactNode;
};

function Piece({ buttonId, piece, content, editable, busy, picked, onPick }: {
  buttonId: string;
  piece: BoardPiece;
  content: ReactNode;
  editable: boolean;
  busy: boolean;
  picked: boolean;
  onPick: () => void;
}) {
  const { isDragging, listeners, setNodeRef, setActivatorNodeRef } = useDraggable({
    id: piece.id,
    disabled: !editable || busy,
  });

  return (
    <div ref={setNodeRef} className={cn(
      "flex min-h-11 items-center rounded-control border border-border bg-bg-raised text-sm",
      isDragging && "opacity-40",
      picked && "ring-2 ring-[var(--color-org-text)]",
    )}>
      {editable ? (
        <>
          <Button
            type="button" id={buttonId}
            variant="ghost" size="lg" className="min-w-0 flex-1 justify-start whitespace-normal px-3 text-left"
            aria-label={`Pick up ${piece.label}`} aria-pressed={picked}
            aria-disabled={busy} onClick={onPick}
          >
            {content}
          </Button>
          <span
            ref={setActivatorNodeRef} {...listeners} aria-hidden="true"
            className="flex size-11 shrink-0 touch-none cursor-grab items-center justify-center text-muted active:cursor-grabbing"
          >
            <GripVertical size={18} />
          </span>
        </>
      ) : (
        <span className="flex min-h-11 items-center gap-2 px-3">{content}</span>
      )}
    </div>
  );
}

function Destination({ id, title, available, selected, onPlace, children }: {
  id: string;
  title: string;
  available: boolean;
  selected?: string;
  onPlace: () => void;
  children: ReactNode;
}) {
  const { isOver, setNodeRef } = useDroppable({ id, disabled: !available });

  return (
    <section ref={setNodeRef} aria-label={title} tabIndex={-1} className={cn(
      "min-w-0 rounded-control border border-border bg-bg-subtle p-2",
      isOver && "ring-2 ring-[var(--color-org-text)]",
    )}>
      {available && selected ? (
        <Button
          type="button"
          variant="secondary" size="lg" className="mb-1 w-full justify-start whitespace-normal px-3 text-left"
          aria-label={`Place ${selected} in ${title}`} onClick={(event) => {
            if (event.detail === 0) event.currentTarget.closest("section")?.focus();
            onPlace();
          }}
        >
          {title}
        </Button>
      ) : (
        <h3 className="flex min-h-11 items-center px-3 text-sm font-medium">{title}</h3>
      )}
      {children}
    </section>
  );
}

/** Mount with a different React key when changing to another board. */
export function SnapBoard({ label, pieces, slots, snapshot, save, renderPiece }: SnapBoardProps) {
  const titleId = useId();
  const [view, setView] = useState<"board" | "list">("board");
  const [selected, setSelected] = useState<Selection>();
  const [dragging, setDragging] = useState<Selection>();
  const board = useBoardMoves(snapshot, save);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const activeId = (dragging ?? selected)?.id;
  const activePiece = pieces.find((piece) => piece.id === activeId);
  const bySlot = new Map<string, BoardPiece>();
  const unplaced = pieces.filter((piece) => {
    if (!Object.hasOwn(board.placements, piece.id)) return true;
    bySlot.set(board.placements[piece.id], piece);
    return false;
  });

  function place(selection: Selection, destination: string | null) {
    setSelected(undefined);
    setDragging(undefined);
    void board.move(selection.id, destination, selection.revision);
  }

  function pieceButtonId(pieceId: string) {
    return `${titleId}-piece-${pieceId}`;
  }

  function cancelSelection() {
    if (selected) document.getElementById(pieceButtonId(selected.id))?.focus();
    setSelected(undefined);
  }

  function pieceView(piece: BoardPiece) {
    return (
      <Piece key={piece.id} buttonId={pieceButtonId(piece.id)} piece={piece} content={renderPiece?.(piece) ?? piece.label}
        editable={Boolean(save)} busy={board.pending} picked={selected?.id === piece.id}
        onPick={() => {
          if (!board.pending) {
            setSelected(selected?.id === piece.id ? undefined : { id: piece.id, revision: board.revision });
          }
        }}
      />
    );
  }

  function changeView() {
    setView(view === "board" ? "list" : "board");
  }

  return (
    <section aria-labelledby={titleId} className="space-y-3" onKeyDown={(event) => {
      if (event.key === "Escape") cancelSelection();
    }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="text-xl font-semibold tracking-tight">{label}</h2>
        <Button type="button" variant="secondary" size="lg" onClick={changeView}>
          {view === "board" ? "List view" : "Board view"}
        </Button>
      </div>
      {save && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="ghost" size="lg" disabled={!board.canUndo || board.pending} onClick={() => {
              setSelected(undefined);
              void board.undo();
            }}>Undo</Button>
            <Button type="button" variant="ghost" size="lg" disabled={!board.canRedo || board.pending} onClick={() => {
              setSelected(undefined);
              void board.redo();
            }}>Redo</Button>
            {selected && (
              <Button type="button" variant="ghost" size="lg" onClick={cancelSelection}>Cancel move</Button>
            )}
          </div>
          <p className="text-sm text-muted" role="status">
            {activePiece
              ? `Choose where to place ${activePiece.label}.`
              : "Select an item, then choose where it goes."}
          </p>
          <div role="status" className="text-sm text-muted">
            {board.pending ? "Saving…" : !board.notice.error && board.notice.text}
          </div>
          {board.notice.error && <p role="alert" className="text-sm text-error">{board.notice.text}</p>}
        </>
      )}
      <DndContext sensors={sensors} collisionDetection={pointerWithin}
        onDragStart={({ active }) => {
          setSelected(undefined);
          setDragging({ id: String(active.id), revision: board.revision });
        }}
        onDragCancel={() => setDragging(undefined)}
        onDragEnd={({ over }) => {
          setDragging(undefined);
          if (over && dragging) place(dragging, over.id === trayId ? null : String(over.id).slice(5));
        }}
      >
        <Destination id={trayId} title="Unplaced"
          available={Boolean(save && !board.pending && activeId && Object.hasOwn(board.placements, activeId))}
          selected={selected ? activePiece?.label : undefined}
          onPlace={() => selected && place(selected, null)}
        >
          <div className="grid max-h-64 gap-2 overflow-y-auto p-1">
            {unplaced.length ? unplaced.map(pieceView) : <p className="px-2 text-sm text-muted">Everything is placed.</p>}
          </div>
        </Destination>
        <div className={cn("grid gap-2", view === "board" && "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4")}>
          {slots.map((slot) => {
            const occupant = bySlot.get(slot.id);
            return (
              <Destination key={slot.id} id={dropId(slot.id)} title={slot.label}
                available={Boolean(save && !board.pending && activeId && !occupant)}
                selected={selected ? activePiece?.label : undefined}
                onPlace={() => selected && place(selected, slot.id)}
              >
                {occupant ? pieceView(occupant) : <p className="px-3 py-1 text-sm text-muted">Open</p>}
              </Destination>
            );
          })}
        </div>
        <DragOverlay dropAnimation={null}>
          {dragging && activePiece && (
            <div className="rounded-control border border-border bg-bg-raised p-3 text-sm shadow-md" aria-hidden>
              {renderPiece?.(activePiece) ?? activePiece.label}
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </section>
  );
}
