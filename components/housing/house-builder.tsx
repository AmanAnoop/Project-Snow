"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import toast from "react-hot-toast";
import { Button, ErrorState, QuickChoices, Section } from "@/components/ui";
import { cn } from "@/lib/utils";
import {
  TEMPLATE_SHAPES,
  firstOpenSpot,
  placementProblem,
  type HouseShape,
  type HouseTemplate,
  type RoomBox,
} from "@/lib/board/house-layout";

/**
 * House builder (#261): draw the house as floors on a grid and put rooms on
 * it. Shown only when the house_builder switch is on (the layout route answers
 * 404 otherwise); the room list below it stays as it is. Everything works by
 * tap and keyboard: pick a room, then pick a square for its top-left corner
 * (arrow keys move between squares, Enter places, Escape cancels).
 */

export interface BuilderRoom {
  id: string;
  room_number: string;
  capacity: number;
}

type Spot = RoomBox & { roomId: string };
type Layout = HouseShape & { revision: number };
type Snapshot = { layout: Layout | null; spots: Spot[] };
type Loaded = Snapshot & { canEdit: boolean };

/** Room sizes in squares, smallest first. */
const SIZES = [
  { id: "small", label: "Small", w: 2, h: 2 },
  { id: "medium", label: "Medium", w: 3, h: 2 },
  { id: "large", label: "Large", w: 4, h: 3 },
] as const;
type SizeId = (typeof SIZES)[number]["id"];
const BEDS = [1, 2, 3] as const;

/** "Room 101" style numbers: the floor, then the next free two-digit number. */
export function nextRoomNumber(floor: number, taken: string[]): string {
  const used = new Set(taken.map((n) => n.trim()));
  for (let i = 1; i < 100; i += 1) {
    const candidate = `${floor}${String(i).padStart(2, "0")}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${floor}-${used.size + 1}`;
}

const bedsLabel = (n: number) => `${n} ${n === 1 ? "bed" : "beds"}`;

export function HouseBuilder({ orgId, rooms, onRoomsChanged }: {
  orgId: string;
  rooms: BuilderRoom[];
  /** Reload the room list after the builder adds a room. */
  onRoomsChanged: () => void;
}) {
  const [state, setState] = useState<"loading" | "off" | "error" | Loaded>("loading");
  const [floor, setFloor] = useState<number | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [size, setSize] = useState<SizeId>("medium");
  const [beds, setBeds] = useState<number>(2);
  /** Rooms whose move the server hasn't answered yet: shown where asked, marked as saving. */
  const [pending, setPending] = useState<Record<string, RoomBox | null>>({});
  /** Rooms this screen created that the room list hasn't reloaded yet. */
  const [added, setAdded] = useState<BuilderRoom[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const instructionRef = useRef<HTMLParagraphElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const floorListRef = useRef<HTMLOListElement>(null);
  /** The newest revision the server has told us, read at send time. */
  const revisionRef = useRef(0);
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/housing/layout?org_id=${encodeURIComponent(orgId)}`).catch(() => null);
    if (!res) return setState("error");
    if (res.status === 404) return setState("off");
    if (!res.ok) return setState("error");
    const data = (await res.json()) as Loaded;
    revisionRef.current = data.layout?.revision ?? 0;
    setState(data);
  }, [orgId]);

  useEffect(() => { void load(); }, [load]);

  // Drop rooms from `added` once the room list has them.
  useEffect(() => {
    setAdded((list) => list.filter((r) => !rooms.some((x) => x.id === r.id)));
  }, [rooms]);

  const loaded = typeof state === "object" ? state : null;
  const layout = loaded?.layout ?? null;
  const canEdit = loaded?.canEdit ?? false;
  const allRooms = useMemo(() => [...rooms, ...added.filter((r) => !rooms.some((x) => x.id === r.id))], [rooms, added]);

  // Where each room is, with moves still saving shown where they were asked to go.
  const spots = useMemo(() => {
    const byRoom = new Map((loaded?.spots ?? []).map((s) => [s.roomId, s as Spot]));
    for (const [roomId, box] of Object.entries(pending)) {
      if (box) byRoom.set(roomId, { roomId, ...box });
      else byRoom.delete(roomId);
    }
    return [...byRoom.values()];
  }, [loaded, pending]);
  const roomById = useMemo(() => new Map(allRooms.map((r) => [r.id, r])), [allRooms]);
  const tray = allRooms.filter((r) => !spots.some((s) => s.roomId === r.id));

  const say = (message: string) => setNotice(message);
  function startBusy() { busyRef.current = true; setBusy(true); }
  function endBusy() { busyRef.current = false; setBusy(false); }
  const focusLater = (fn: () => void) => setTimeout(fn, 0);

  function applySnapshot(snap: Snapshot) {
    revisionRef.current = snap.layout?.revision ?? revisionRef.current;
    setState((s) => (typeof s === "object" ? { ...s, layout: snap.layout, spots: snap.spots } : s));
  }

  async function saveShape(shape: HouseShape) {
    if (busyRef.current) return;
    startBusy();
    say("Saving the house…");
    const res = await fetch("/api/housing/layout", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, ...shape, expectedRevision: layout ? revisionRef.current : undefined }),
    }).catch(() => null);
    endBusy();
    const body = res ? await res.json().catch(() => null) : null;
    if (res?.ok && body?.layout) {
      applySnapshot(body);
      say(`Saved. The house has ${body.layout.floors} ${body.layout.floors === 1 ? "floor" : "floors"}.`);
      return;
    }
    if (body?.status === "conflict") {
      applySnapshot(body);
      say("Someone else changed the house. This is the latest, so try again.");
      return;
    }
    const reason = body?.error ?? "Couldn't save the house. Try again.";
    say(reason);
    toast.error(reason);
  }

  /** Saves one room's place. The caller holds `busy`. */
  async function place(roomId: string, box: RoomBox | null, roomNumber?: string): Promise<boolean> {
    const label = `Room ${roomNumber ?? roomById.get(roomId)?.room_number ?? ""}`.trim();
    setPending((p) => ({ ...p, [roomId]: box }));
    say(`Saving ${label}…`);
    const res = await fetch("/api/housing/layout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, roomId, expectedRevision: revisionRef.current, box }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => null) : null;
    setPending((p) => {
      const next = { ...p };
      delete next[roomId];
      return next;
    });
    if (res?.ok && body?.status === "saved") {
      applySnapshot(body);
      say(box ? `${label} saved on floor ${box.floor}.` : `${label} is back in the tray.`);
      return true;
    }
    if (body?.status === "conflict") {
      applySnapshot(body);
      say("Someone else changed the house. This is the latest, so choose again.");
      return false;
    }
    if (body?.status === "failed") {
      say(`${label} wasn't moved. ${body.error}`);
      toast.error(body.error);
      return false;
    }
    // No answer, or the server's answer was lost: the move may or may not have saved.
    await load();
    const reason = res ? "Couldn't confirm the move, so the drawing was reloaded. Check where the room is." : "Couldn't reach the server. Check your connection and try again.";
    say(reason);
    toast.error(reason);
    return false;
  }

  function sizeOf(roomId: string) {
    const placed = spots.find((s) => s.roomId === roomId);
    if (placed) return { w: placed.w, h: placed.h };
    const chosen = SIZES.find((s) => s.id === size) ?? SIZES[1];
    return { w: chosen.w, h: chosen.h };
  }

  function pick(roomId: string | null) {
    setPicked(roomId);
    if (roomId) focusLater(() => instructionRef.current?.focus());
  }

  async function onSquare(f: number, x: number, y: number) {
    if (!layout || !picked || busyRef.current) return;
    const { w, h } = sizeOf(picked);
    const box = { floor: f, x, y, w, h };
    const problem = placementProblem(layout, box, spots.filter((s) => s.roomId !== picked));
    if (problem) {
      say(problem);
      return;
    }
    const roomId = picked;
    setPicked(null);
    startBusy();
    const saved = await place(roomId, box);
    endBusy();
    focusLater(() => {
      const target = saved ? gridRef.current?.querySelector<HTMLElement>(`[data-room="${roomId}"]`) : null;
      (target ?? headingRef.current)?.focus();
    });
  }

  async function backToTray(roomId: string) {
    if (busyRef.current) return;
    setPicked(null);
    startBusy();
    await place(roomId, null);
    endBusy();
    focusLater(() => headingRef.current?.focus());
  }

  async function addRoom(f: number) {
    if (!layout || busyRef.current) return;
    const { w, h } = SIZES.find((s) => s.id === size) ?? SIZES[1];
    const spot = firstOpenSpot(layout, f, w, h, spots);
    if (!spot) {
      say(`Floor ${f} has no open space for a ${size} room. Try a smaller size or add a floor.`);
      return;
    }
    startBusy();
    const number = nextRoomNumber(f, allRooms.map((r) => r.room_number));
    const res = await fetch("/api/housing/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, roomNumber: number, capacity: beds, floor: f }),
    }).catch(() => null);
    const created = res?.ok ? ((await res.json().catch(() => null)) as BuilderRoom | null) : null;
    if (!created?.id) {
      endBusy();
      say("Couldn't add the room. Try again.");
      toast.error("Couldn't add the room. Try again.");
      return;
    }
    const room = { id: created.id, room_number: created.room_number ?? number, capacity: created.capacity ?? beds };
    setAdded((list) => [...list, room]);
    onRoomsChanged();
    const saved = await place(room.id, spot, room.room_number);
    endBusy();
    if (!saved) say(`Room ${room.room_number} was added and is waiting in the tray.`);
  }

  /** Arrow keys move between squares; Escape puts the room down. */
  function onSquareKey(e: KeyboardEvent<HTMLButtonElement>, x: number, y: number) {
    if (!layout) return;
    if (e.key === "Escape") {
      e.preventDefault();
      setPicked(null);
      focusLater(() => headingRef.current?.focus());
      return;
    }
    const moves: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const step = moves[e.key];
    if (!step) return;
    e.preventDefault();
    const nx = Math.min(layout.cols - 1, Math.max(0, x + step[0]));
    const ny = Math.min(layout.rows - 1, Math.max(0, y + step[1]));
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-square="${nx},${ny}"]`)?.focus();
  }

  if (state === "loading" || state === "off") return null;
  if (state === "error") {
    return (
      <Section title="House">
        <ErrorState title="The house drawing didn't load" onRetry={() => void load()} className="my-3" />
      </Section>
    );
  }
  // Members see the drawing only once an officer has made one.
  if (!layout && !canEdit) return null;

  const live = <p role="status" aria-live="polite" className="sr-only">{notice}</p>;

  if (!layout) {
    return (
      <Section title="House">
        {live}
        <div className="space-y-3 py-3">
          <p className="text-sm">Draw your house to see rooms where they really are. Start from a shape; you can change it after.</p>
          <fieldset disabled={busy} aria-busy={busy}>
            <QuickChoices<HouseTemplate>
              label="Starting shape"
              value={null}
              options={Object.values(TEMPLATE_SHAPES).map((t) => ({ value: t.template, label: t.label, detail: t.hint }))}
              onChange={(t) => void saveShape(TEMPLATE_SHAPES[t])}
            />
          </fieldset>
          {busy && <p className="text-xs text-muted">Saving the house…</p>}
          {allRooms.length > 0 && (
            <p className="text-xs text-muted">Your {allRooms.length} existing {allRooms.length === 1 ? "room waits" : "rooms wait"} in a tray to be placed. Nothing in the list changes.</p>
          )}
        </div>
      </Section>
    );
  }

  const floors = Array.from({ length: layout.floors }, (_, i) => layout.floors - i);

  if (floor == null || floor > layout.floors) {
    return (
      <Section title="House">
        {live}
        <div className="space-y-3 py-3">
          <p className="text-xs text-muted">Tap a floor to open it.</p>
          <ol ref={floorListRef} className="mx-auto flex max-w-sm flex-col gap-1" aria-label="Floors, top first">
            {floors.map((f) => {
              const count = spots.filter((s) => s.floor === f).length;
              return (
                <li key={f}>
                  <button
                    type="button"
                    data-floor={f}
                    onClick={() => { setFloor(f); focusLater(() => headingRef.current?.focus()); }}
                    className="flex min-h-14 w-full items-center justify-between rounded-control border border-border bg-bg-raised px-4 text-left hover:bg-bg-subtle"
                  >
                    <span className="text-sm font-medium">Floor {f}</span>
                    <span className="text-xs text-muted">{count} {count === 1 ? "room" : "rooms"}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          {canEdit && tray.length > 0 && (
            <p className="text-center text-xs text-muted">{tray.length} {tray.length === 1 ? "room is" : "rooms are"} waiting in the tray.</p>
          )}
          {canEdit && (
            <div className="flex justify-center">
              <Button size="lg" variant="secondary" disabled={busy || layout.floors >= 8} onClick={() => void saveShape({ ...layout, floors: layout.floors + 1 })}>
                <Plus size={16} /> Add a floor
              </Button>
            </div>
          )}
        </div>
      </Section>
    );
  }

  const here = spots.filter((s) => s.floor === floor);
  const pickedRoom = picked ? roomById.get(picked) : null;
  const leaveFloor = () => {
    const was = floor;
    setFloor(null);
    setPicked(null);
    focusLater(() => floorListRef.current?.querySelector<HTMLElement>(`[data-floor="${was}"]`)?.focus());
  };

  return (
    <Section title="House">
      {live}
      <div className="space-y-3 py-3">
        <div className="flex items-center gap-2">
          <Button size="lg" variant="secondary" onClick={leaveFloor} aria-label="Back to all floors">
            <ArrowLeft size={16} />
          </Button>
          <h3 ref={headingRef} tabIndex={-1} className="text-sm font-medium outline-none">Floor {floor}</h3>
        </div>

        {canEdit && (
          <p ref={instructionRef} tabIndex={-1} className="text-sm text-muted outline-none">
            {pickedRoom
              ? `Now tap the square for the top-left corner of Room ${pickedRoom.room_number}. Arrow keys move, Escape cancels.`
              : "Tap a room, then tap where it goes."}
          </p>
        )}

        {/* The squares scroll inside this box on a narrow phone; the page doesn't. */}
        <div className="overflow-x-auto">
          <div
            ref={gridRef}
            role="group"
            aria-label={`Floor ${floor}, ${layout.cols} squares across and ${layout.rows} deep`}
            className="relative grid"
            style={{
              gridTemplateColumns: `repeat(${layout.cols}, 44px)`,
              gridTemplateRows: `repeat(${layout.rows}, 44px)`,
              width: layout.cols * 44,
            }}
          >
            {Array.from({ length: layout.rows }, (_, y) =>
              Array.from({ length: layout.cols }, (_, x) => {
                const style = { gridColumn: x + 1, gridRow: y + 1 };
                return canEdit && picked ? (
                  <button
                    key={`${x},${y}`}
                    type="button"
                    style={style}
                    data-square={`${x},${y}`}
                    tabIndex={x === 0 && y === 0 ? 0 : -1}
                    aria-label={`Square ${x + 1} across, ${y + 1} down`}
                    disabled={busy}
                    onClick={() => void onSquare(floor, x, y)}
                    onKeyDown={(e) => onSquareKey(e, x, y)}
                    className="size-full border border-dashed border-border hover:bg-bg-subtle focus-visible:bg-bg-subtle"
                  />
                ) : (
                  <div key={`${x},${y}`} style={style} className="size-full border border-dotted border-border" aria-hidden="true" />
                );
              }))}
            {here.map((s) => {
              const room = roomById.get(s.roomId);
              const saving = s.roomId in pending;
              const isPicked = picked === s.roomId;
              const label = `Room ${room?.room_number ?? ""}`.trim();
              const style = { gridColumn: `${s.x + 1} / span ${s.w}`, gridRow: `${s.y + 1} / span ${s.h}` };
              const cls = cn(
                "z-10 m-0.5 flex flex-col items-start justify-start rounded-control border bg-bg-raised p-1.5 text-left text-xs",
                saving ? "border-dashed border-border text-muted" : "border-border-strong",
                isPicked && "ring-2 ring-[var(--color-org-text)]",
                // While a room is picked, every room lets taps through to the squares beneath.
                picked && "pointer-events-none",
                picked && !isPicked && "opacity-70",
              );
              const content = (
                <>
                  <span className="font-medium">{label}</span>
                  <span className="text-muted">{saving ? "Saving…" : room ? bedsLabel(room.capacity) : ""}</span>
                </>
              );
              return canEdit ? (
                <button
                  key={s.roomId}
                  type="button"
                  style={style}
                  data-room={s.roomId}
                  className={cls}
                  aria-pressed={isPicked}
                  aria-label={`${label}, ${saving ? "saving" : "placed"}. ${isPicked ? "Picked up" : "Pick up to move"}`}
                  tabIndex={picked ? -1 : 0}
                  disabled={saving || busy}
                  onClick={() => pick(isPicked ? null : s.roomId)}
                >
                  {content}
                </button>
              ) : (
                <div key={s.roomId} style={style} className={cls}>{content}</div>
              );
            })}
          </div>
        </div>

        {canEdit && (
          <div className="space-y-3">
            {picked && (
              <div className="flex flex-wrap gap-2">
                {spots.some((s) => s.roomId === picked) && (
                  <Button size="lg" variant="secondary" disabled={busy} onClick={() => void backToTray(picked)}>
                    Back to tray
                  </Button>
                )}
                <Button size="lg" variant="secondary" onClick={() => pick(null)}>Cancel</Button>
              </div>
            )}

            <div role="group" aria-label="Room size" className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">Room size</span>
              {SIZES.map((s) => (
                <Button
                  key={s.id}
                  size="lg"
                  variant="secondary"
                  aria-pressed={size === s.id}
                  className={cn(size === s.id && "ring-2 ring-[var(--color-org-text)]")}
                  onClick={() => setSize(s.id)}
                >
                  {s.label}
                </Button>
              ))}
            </div>

            <div role="group" aria-label="Beds in each new room" className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">Beds in each new room</span>
              {BEDS.map((n) => (
                <Button
                  key={n}
                  size="lg"
                  variant="secondary"
                  aria-pressed={beds === n}
                  aria-label={bedsLabel(n)}
                  className={cn(beds === n && "ring-2 ring-[var(--color-org-text)]")}
                  onClick={() => setBeds(n)}
                >
                  {n}
                </Button>
              ))}
            </div>

            <Button size="lg" variant="primary" disabled={busy} onClick={() => void addRoom(floor)}>
              <Plus size={16} /> Add a room on floor {floor}
            </Button>

            {tray.length > 0 && (
              <div>
                <p className="mb-1 text-xs font-medium text-muted">Tray: rooms not placed yet</p>
                <ul className="flex flex-wrap gap-2">
                  {tray.map((r) => (
                    <li key={r.id}>
                      <Button
                        size="lg"
                        variant="secondary"
                        aria-pressed={picked === r.id}
                        disabled={busy}
                        className={cn(picked === r.id && "ring-2 ring-[var(--color-org-text)]")}
                        onClick={() => pick(picked === r.id ? null : r.id)}
                      >
                        Room {r.room_number}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-xs text-muted">Bed counts, rent and room numbers can be changed in the room list below.</p>
          </div>
        )}
      </div>
    </Section>
  );
}
