"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { EmptyState } from "./feedback";

export type StackSide = "left" | "right";

export interface StackChoice {
  /** The button: "Approve" */
  label: string;
  /** Said afterwards: "Approved" */
  done: string;
}

export interface CardStackProps<T> {
  items: T[];
  getKey: (item: T) => string;
  /** Who or what it is, for the undo line and screen readers: "Sam Lee". */
  getName: (item: T) => string;
  /** Everything needed to decide. */
  renderCard: (item: T) => React.ReactNode;
  /** Usually the "no" side. */
  left: StackChoice;
  /** Usually the "yes" side. */
  right: StackChoice;
  /**
   * Called once the five seconds to undo are over, the next card is decided or
   * the person leaves. Return a sentence when it fails: the card comes back
   * with the reason. Must be safe to call from a page that is closing.
   */
  onDecide: (item: T, side: StackSide) => void | string | undefined | Promise<void | string | undefined>;
  /** Off for serious things: cases, injuries, hardship, votes on people. */
  swipe?: boolean;
  empty?: React.ReactNode;
  className?: string;
}

const UNDO_MS = 5000;
/** The rest of a double tap must not decide the next card. */
const SECOND_TAP_MS = 300;
const START_PX = 10;
const DECIDE_PX = 96;

interface Held<T> { item: T; key: string; side: StackSide; timer: ReturnType<typeof setTimeout> }

/** One decision at a time. Swipe or tap, five seconds to undo, and a plain list one tap away. */
export function CardStack<T>({ items, getKey, getName, renderCard, left, right, onDecide, swipe = true, empty, className }: CardStackProps<T>) {
  const [gone, setGone] = React.useState<ReadonlySet<string>>(new Set());
  const [reasons, setReasons] = React.useState<Readonly<Record<string, string>>>({});
  const [held, setHeld] = React.useState<{ name: string; side: StackSide } | null>(null);
  const [asList, setAsList] = React.useState(false);
  const heldRef = React.useRef<Held<T> | null>(null);
  const decidedAt = React.useRef(0);
  const root = React.useRef<HTMLDivElement>(null);
  const onDecideRef = React.useRef(onDecide);
  React.useEffect(() => { onDecideRef.current = onDecide; });

  const send = React.useCallback(async () => {
    const decision = heldRef.current;
    if (!decision) return;
    heldRef.current = null;
    clearTimeout(decision.timer);
    setHeld(null);
    let reason: string | void | undefined;
    try {
      reason = await onDecideRef.current(decision.item, decision.side);
    } catch (err) {
      console.error("[card-stack]", err);
      reason = "Couldn't save that. Try again.";
    }
    if (!reason) return;
    const why = reason;
    setReasons((all) => ({ ...all, [decision.key]: why }));
    setGone((all) => without(all, decision.key));
  }, []);

  // Leaving, or putting the phone away, sends the decision instead of losing it.
  React.useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") void send(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", send);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", send);
      void send();
    };
  }, [send]);

  // Forget cards the page has taken away, so the same one can come back later.
  const keys = items.map(getKey).join("\n");
  React.useEffect(() => {
    const present = new Set(keys.split("\n"));
    setGone((all) => {
      const kept = [...all].filter((key) => present.has(key) || key === heldRef.current?.key);
      return kept.length === all.size ? all : new Set(kept);
    });
  }, [keys]);

  function decide(item: T, side: StackSide) {
    if (Date.now() - decidedAt.current < SECOND_TAP_MS) return;
    decidedAt.current = Date.now();
    const key = getKey(item);
    if (heldRef.current?.key === key) return;
    void send();
    heldRef.current = { item, key, side, timer: setTimeout(() => void send(), UNDO_MS) };
    setHeld({ name: getName(item), side });
    setGone((all) => new Set(all).add(key));
    setReasons((all) => Object.fromEntries(Object.entries(all).filter(([other]) => other !== key)));
    // The buttons go away with the last card; keep the keyboard here.
    if (waiting.length === 1) root.current?.focus();
  }

  function undo() {
    const decision = heldRef.current;
    if (!decision) return;
    clearTimeout(decision.timer);
    heldRef.current = null;
    setHeld(null);
    setGone((all) => without(all, decision.key));
  }

  const waiting = items.filter((item) => !gone.has(getKey(item)));
  const top = waiting[0];

  const buttons = (item: T) => (
    <div className="grid grid-cols-2 gap-3">
      <Button type="button" size="lg" variant="secondary" onClick={() => decide(item, "left")} aria-label={`${left.label}: ${getName(item)}`}>{left.label}</Button>
      <Button type="button" size="lg" variant={asList ? "secondary" : "primary"} onClick={() => decide(item, "right")} aria-label={`${right.label}: ${getName(item)}`}>{right.label}</Button>
    </div>
  );
  const why = (item: T) => reasons[getKey(item)] && <p role="alert" className="text-[13px] text-error">{reasons[getKey(item)]}</p>;

  return (
    <div ref={root} tabIndex={-1} className={cn("flex flex-col gap-3 outline-none", className)}>
      {waiting.length > 0 && (
        <div className="flex min-h-11 items-center justify-between gap-3">
          <p className="text-xs text-muted">{waiting.length === 1 ? "1 left" : `${waiting.length} left`}</p>
          {(waiting.length > 1 || asList) && (
            <button type="button" aria-pressed={asList} onClick={() => setAsList(!asList)} className="inline-flex min-h-11 items-center text-[13px] font-medium text-foreground underline underline-offset-4">
              {asList ? "One at a time" : "Show as a list"}
            </button>
          )}
        </div>
      )}

      {!top && (empty ?? <EmptyState title="All done" />)}

      {top && !asList && (
        <>
          <SwipeCard key={getKey(top)} enabled={swipe} left={left.label} right={right.label} onSwipe={(side) => decide(top, side)}>
            {renderCard(top)}
          </SwipeCard>
          {why(top)}
          {buttons(top)}
        </>
      )}

      {top && asList && (
        <ul className="m-0 list-none p-0">
          {waiting.map((item) => (
            <li key={getKey(item)} className="flex flex-col gap-3 border-b border-border py-4">
              {renderCard(item)}
              {why(item)}
              {buttons(item)}
            </li>
          ))}
        </ul>
      )}

      <div role="status" className="min-h-11">
        {held && (
          <span className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate text-[13px] text-muted">{(held.side === "left" ? left : right).done} {held.name}</span>
            <button type="button" onClick={undo} className="inline-flex min-h-11 shrink-0 items-center px-3 text-[13px] font-semibold text-foreground underline underline-offset-4">Undo</button>
          </span>
        )}
      </div>
    </div>
  );
}

function without(all: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(all);
  next.delete(key);
  return next;
}

/** Follows a sideways drag. Up and down still scrolls the page. */
function SwipeCard({ enabled, left, right, onSwipe, children }: { enabled: boolean; left: string; right: string; onSwipe: (side: StackSide) => void; children: React.ReactNode }) {
  const [dx, setDx] = React.useState(0);
  const start = React.useRef<{ x: number; y: number; id: number; dragging: boolean } | null>(null);
  const moved = React.useRef(false);

  function end(e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const s = start.current;
    start.current = null;
    setDx(0);
    if (cancelled || !s?.dragging) return;
    const distance = e.clientX - s.x;
    if (Math.abs(distance) >= DECIDE_PX) onSwipe(distance < 0 ? "left" : "right");
  }

  const dragging = dx !== 0;
  return (
    <div
      data-swipe-card
      className={cn("relative rounded-card border border-border bg-bg-raised p-5", enabled && "touch-pan-y", !dragging && "transition-transform duration-base ease-out-soft", dragging && "select-none")}
      style={dragging ? { transform: `translateX(${dx}px) rotate(${dx / 40}deg)` } : undefined}
      onPointerDown={(e) => {
        moved.current = false;
        if (!enabled || !e.isPrimary || e.button !== 0) return;
        // Typing in a field on the card is not a swipe.
        if ((e.target as HTMLElement).closest("input, textarea, select")) return;
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, dragging: false };
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s || s.id !== e.pointerId) return;
        const x = e.clientX - s.x;
        const y = e.clientY - s.y;
        if (!s.dragging) {
          if (Math.abs(y) > START_PX && Math.abs(y) > Math.abs(x)) { start.current = null; return; }
          if (Math.abs(x) < START_PX) return;
          s.dragging = true;
          moved.current = true;
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }
        setDx(x);
      }}
      onPointerUp={(e) => end(e, false)}
      onPointerCancel={(e) => end(e, true)}
      // Letting go over a link on the card must not open it.
      onClickCapture={(e) => { if (moved.current) { e.preventDefault(); e.stopPropagation(); moved.current = false; } }}
      onDragStart={(e) => e.preventDefault()}
    >
      {children}
      {dragging && (
        <span aria-hidden className={cn("absolute -top-3 rounded-full bg-ink px-3 py-1 text-xs font-semibold text-ink-foreground", dx < 0 ? "right-3" : "left-3")} style={{ opacity: Math.min(1, Math.abs(dx) / DECIDE_PX) }}>
          {dx < 0 ? left : right}
        </span>
      )}
    </div>
  );
}
