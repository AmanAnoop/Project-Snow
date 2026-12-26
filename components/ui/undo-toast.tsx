"use client";

import * as React from "react";
import toast from "react-hot-toast";

type Outcome = void | string | undefined;

/**
 * Says what was done and offers to take it back.
 *
 *   undoToast("Task finished", async () => {
 *     const r = await mutate("/api/tasks", { method: "PATCH", body: { id, status: "todo" } }, { silent: true });
 *     if (!r.ok) return r.error;
 *     setTasks(before);
 *   });
 *
 * Call it after the change has saved, and only where undoing is truly
 * possible. Money, access and messages show a review first instead.
 * Return a sentence from `undo` when it fails.
 */
export function undoToast(message: string, undo: () => Outcome | Promise<Outcome>, { seconds = 5 }: { seconds?: number } = {}): void {
  const id = `undo-${crypto.randomUUID()}`;
  toast(<UndoBody message={message} undo={undo} id={id} />, { id, duration: seconds * 1000 });
}

function UndoBody({ message, undo, id }: { message: string; undo: () => Outcome | Promise<Outcome>; id: string }) {
  const used = React.useRef(false);

  async function run() {
    if (used.current) return;
    used.current = true;
    // Stays up until the answer is known, however long that takes.
    toast.loading("Undoing…", { id, duration: Infinity });
    let reason: Outcome;
    try {
      reason = await undo();
    } catch (err) {
      console.error("[undo]", err);
      reason = "Couldn't undo that. Check your connection.";
    }
    // Still possible, so the button comes back next to the reason.
    if (reason) toast(<UndoBody key={reason + Date.now()} message={reason} undo={undo} id={id} />, { id, duration: 8000, icon: null });
    else toast.success("Undone", { id, duration: 2000 });
  }

  return (
    <span className="flex w-full items-center justify-between gap-3">
      <span className="min-w-0">{message}</span>
      <button type="button" onClick={() => void run()} className="-my-2 inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-[13px] font-semibold text-foreground hover:bg-bg-subtle">
        Undo
      </button>
    </span>
  );
}
