"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import toast from "react-hot-toast";
import { Button, QuickChoices, Section } from "@/components/ui";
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
 * tap and keyboard: pick a room, then pick a square for its top-left corner.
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

/** "Room 101" style numbers: the floor, then the next free two-digit number. */
export function nextRoomNumber(floor: number, taken: string[]): string {
  const used = new Set(taken.map((n) => n.trim()));
  for (let i = 1; i < 100; i += 1) {
    const candidate = `${floor}${String(i).padStart(2, "0")}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${floor}-${used.size + 1}`;
}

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
  /** Rooms whose move the server hasn't answered yet: shown where asked, marked as saving. */
  const [pending, setPending] = useState<Record<string, RoomBox | null>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/housing/layout?org_id=${encodeURIComponent(orgId)}`).catch(() => null);
    if (!res) return setState("error");
    if (res.status === 404) return setState("off");
    if (!res.ok) return setState("error");
    setState((await res.json()) as Loaded);
  }, [orgId]);

  useEffect(() => { void load(); }, [load]);

  const loaded = typeof state === "object" ? state : null;
  const layout = loaded?.layout ?? null;
  const canEdit = loaded?.canEdit ?? false;

  // Where each room is, with moves still saving shown where they were asked to go.
  const spots = useMemo(() => {
    const byRoom = new Map((loaded?.spots ?? []).map((s) => [s.roomId, s as Spot]));
    for (const [roomId, box] of Object.entries(pending)) {
      if (box) byRoom.set(roomId, { roomId, ...box });
      else byRoom.delete(roomId);
    }
    return [...byRoom.values()];
  }, [loaded, pending]);
  const roomById = useMemo(() => new Map(rooms.map((r) => [r.id, r])), [rooms]);
  const tray = rooms.filter((r) => !spots.some((s) => s.roomId === r.id));

  function say(message: string) {
    setNotice(message);
  }

  function applySnapshot(snap: Snapshot) {
    setState((s) => (typeof s === "object" ? { ...s, layout: snap.layout, spots: snap.spots } : s));
  }

  async function saveShape(shape: HouseShape) {
    if (busy) return;
    setBusy(true);
    const res = await fetch("/api/housing/layout", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, ...shape, expectedRevision: layout?.revision }),
    }).catch(() => null);
    setBusy(false);
    const body = res ? await res.json().catch(() => null) : null;
    if (res?.ok && body?.layout) {
      applySnapshot(body);
      say(`Saved. The house has ${body.layout.floors} ${body.layout.floors === 1 ? "floor" : "floors"}.`);
      return true;
    }
    if (body?.status === "conflict") {
      applySnapshot(body);
      say("Someone else changed the house. This is the latest, so try again.");
      return false;
    }
    toast.error(body?.error ?? "Couldn't save the house. Try again.");
    return false;
  }

  async function place(roomId: string, box: RoomBox | null, revision: number, roomNumber?: string): Promise<boolean> {
    const label = `Room ${roomNumber ?? roomById.get(roomId)?.room_number ?? ""}`.trim();
    setPending((p) => ({ ...p, [roomId]: box }));
    say(`Saving ${label}…`);
    const res = await fetch("/api/housing/layout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, roomId, expectedRevision: revision, box }),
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
    const reason = body?.error ?? (res ? "Couldn't move the room. Try again." : "Couldn't reach the server. Check your connection and try again.");
    say(`${label} wasn't moved. ${reason}`);
    toast.error(reason);
    return false;
  }

  function sizeOf(roomId: string) {
    const placed = spots.find((s) => s.roomId === roomId);
    if (placed) return { w: placed.w, h: placed.h };
    const chosen = SIZES.find((s) => s.id === size) ?? SIZES[1];
    return { w: chosen.w, h: chosen.h };
  }

  async function onSquare(f: number, x: number, y: number) {
    if (!layout || !picked || busy) return;
    const { w, h } = sizeOf(picked);
    const box = { floor: f, x, y, w, h };
    const problem = placementProblem(layout, box, spots.filter((s) => s.roomId !== picked));
    if (problem) {
      say(problem);
      return;
    }
    const roomId = picked;
    setPicked(null);
    await place(roomId, box, layout.revision);
  }

  async function addRoom(f: number) {
    if (!layout || busy) return;
    const { w, h } = SIZES.find((s) => s.id === size) ?? SIZES[1];
    const spot = firstOpenSpot(layout, f, w, h, spots);
    if (!spot) {
      say(`Floor ${f} has no open space for a ${size} room. Try a smaller size or add a floor.`);
      return;
    }
    setBusy(true);
    const number = nextRoomNumber(f, rooms.map((r) => r.room_number));
    const res = await fetch("/api/housing/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, roomNumber: number, capacity: 2, floor: f }),
    }).catch(() => null);
    const room = res?.ok ? ((await res.json()) as BuilderRoom) : null;
    setBusy(false);
    if (!room) {
      toast.error("Couldn't add the room. Try again.");
      return;
    }
    onRoomsChanged();
    await place(room.id, spot, layout.revision, room.room_number);
  }

  if (state === "loading" || state === "off") return null;
  if (state === "error") {
    return (
      <Section title="House">
        <p className="py-3 text-sm text-muted">
          The house drawing didn&apos;t load. <button type="button" className="underline" onClick={() => void load()}>Try again</button>
        </p>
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
          <QuickChoices<HouseTemplate>
            label="Starting shape"
            value={null}
            options={Object.values(TEMPLATE_SHAPES).map((t) => ({ value: t.template, label: t.label, detail: t.hint }))}
            onChange={(t) => void saveShape(TEMPLATE_SHAPES[t])}
          />
          {rooms.length > 0 && (
            <p className="text-xs text-muted">Your {rooms.length} existing {rooms.length === 1 ? "room waits" : "rooms wait"} in a tray to be placed. Nothing in the list changes.</p>
          )}
        </div>
      </Section>
    );
  }

  const floors = Array.from({ length: layout.floors }, (_, i) => layout.floors - i);

  if (floor == null || floor > layout.floors) {
    return (
      <Section title="House" action={canEdit ? (
        <Button size="sm" variant="secondary" disabled={busy || layout.floors >= 8} onClick={() => void saveShape({ ...layout, floors: layout.floors + 1 })}>
          <Plus size={14} /> Add floor
        </Button>
      ) : undefined}>
        {live}
        <div className="py-3">
          <p className="mb-2 text-xs text-muted">Tap a floor to open it.</p>
          <ol className="mx-auto flex max-w-sm flex-col gap-1" aria-label="Floors, top first">
            {floors.map((f) => {
              const count = spots.filter((s) => s.floor === f).length;
              return (
                <li key={f}>
                  <button
                    type="button"
                    onClick={() => { setFloor(f); setTimeout(() => headingRef.current?.focus(), 0); }}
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
            <p className="mt-2 text-center text-xs text-muted">{tray.length} {tray.length === 1 ? "room is" : "rooms are"} waiting in the tray.</p>
          )}
        </div>
      </Section>
    );
  }

  const here = spots.filter((s) => s.floor === floor);
  const pickedRoom = picked ? roomById.get(picked) : null;

  return (
    <Section title="House">
      {live}
      <div className="space-y-3 py-3">
        <div className="flex items-center gap-2">
          <Button size="lg" variant="secondary" onClick={() => { setFloor(null); setPicked(null); }} aria-label="Back to all floors">
            <ArrowLeft size={16} />
          </Button>
          <h3 ref={headingRef} tabIndex={-1} className="text-sm font-medium outline-none">Floor {floor}</h3>
        </div>

        {canEdit && (
          <p className="text-sm text-muted">
            {pickedRoom
              ? `Now tap the square for the top-left corner of Room ${pickedRoom.room_number}.`
              : "Tap a room, then tap where it goes."}
          </p>
        )}

        <div className="overflow-x-auto">
          <div
            role="grid"
            aria-label={`Floor ${floor}, ${layout.cols} squares across and ${layout.rows} deep`}
            className="relative grid"
            style={{
              gridTemplateColumns: `repeat(${layout.cols}, 44px)`,
              gridTemplateRows: `repeat(${layout.rows}, 44px)`,
              width: layout.cols * 44,
            }}
          >
            {Array.from({ length: layout.rows }, (_, y) => (
              <div role="row" key={y} className="contents">
                {Array.from({ length: layout.cols }, (_, x) => (
                  <div role="gridcell" key={x} style={{ gridColumn: x + 1, gridRow: y + 1 }}>
                    {canEdit && picked ? (
                      <button
                        type="button"
                        aria-label={`Square ${x + 1} across, ${y + 1} down`}
                        onClick={() => void onSquare(floor, x, y)}
                        className="size-full border border-dashed border-border hover:bg-bg-subtle focus-visible:bg-bg-subtle"
                      />
                    ) : (
                      <div className="size-full border border-dotted border-border" aria-hidden="true" />
                    )}
                  </div>
                ))}
              </div>
            ))}
            {here.map((s) => {
              const room = roomById.get(s.roomId);
              const saving = s.roomId in pending;
              const isPicked = picked === s.roomId;
              const label = `Room ${room?.room_number ?? "?"}`;
              const style = { gridColumn: `${s.x + 1} / span ${s.w}`, gridRow: `${s.y + 1} / span ${s.h}` };
              const cls = cn(
                "z-10 m-0.5 flex flex-col items-start justify-start rounded-control border bg-bg-raised p-1.5 text-left text-xs",
                saving ? "border-dashed border-border text-muted" : "border-border-strong",
                isPicked && "ring-2 ring-[var(--color-org-text)]",
                picked && !isPicked && "pointer-events-none opacity-70",
              );
              const content = (
                <>
                  <span className="font-medium">{label}</span>
                  <span className="text-muted">{saving ? "Saving…" : `${room?.capacity ?? 1} ${room?.capacity === 1 ? "bed" : "beds"}`}</span>
                </>
              );
              return canEdit ? (
                <button
                  key={s.roomId}
                  type="button"
                  style={style}
                  className={cls}
                  aria-pressed={isPicked}
                  aria-label={`${label}, ${saving ? "saving" : "placed"}. ${isPicked ? "Picked up" : "Pick up to move"}`}
                  disabled={saving}
                  onClick={() => setPicked(isPicked ? null : s.roomId)}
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
            {picked && spots.some((s) => s.roomId === picked) && (
              <div className="flex flex-wrap gap-2">
                <Button size="lg" variant="secondary" onClick={() => { const id = picked; setPicked(null); void place(id, null, layout.revision); }}>
                  Back to tray
                </Button>
                <Button size="lg" variant="secondary" onClick={() => setPicked(null)}>Cancel</Button>
              </div>
            )}

            <div role="group" aria-label="Size for new rooms" className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted">New rooms are</span>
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

            <Button size="lg" variant="accent" disabled={busy} onClick={() => void addRoom(floor)}>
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
                        className={cn(picked === r.id && "ring-2 ring-[var(--color-org-text)]")}
                        onClick={() => setPicked(picked === r.id ? null : r.id)}
                      >
                        Room {r.room_number}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </Section>
  );
}
