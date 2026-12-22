"use client";

import * as React from "react";
import { Button } from "./button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog";

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  /** The question: "Delete this task?" */
  title: string;
  /** What will happen, and whether it can be undone. */
  description?: string;
  /** Says what the button does: "Delete task", not "OK". */
  confirmLabel: string;
  cancelLabel?: string;
  /** For actions that delete or cannot be undone. */
  danger?: boolean;
  /**
   * The dialog waits for this, then closes. Return a sentence to stay open
   * and show why it failed.
   */
  onConfirm: () => void | string | undefined | Promise<void | string | undefined>;
  /** Extra fields, such as a reason. */
  children?: React.ReactNode;
  /** Where the keyboard goes on close. Found automatically; only ConfirmProvider sets it. */
  returnFocusTo?: HTMLElement | null;
}

/**
 * Asks before doing something. Replaces the browser's own pop-up.
 *
 *   <ConfirmDialog
 *     open={open} onClose={() => setOpen(false)} danger
 *     title="Delete this document?" description="This cannot be undone." confirmLabel="Delete document"
 *     onConfirm={async () => {
 *       const r = await mutate(`/api/documents?id=${id}`, { method: "DELETE" }, { silent: true });
 *       if (!r.ok) return r.error;
 *     }}
 *   />
 *
 * For a plain yes or no inside existing code, `useConfirm` is shorter.
 */
export function ConfirmDialog({ open, onClose, title, description, confirmLabel, cancelLabel = "Cancel", danger, onConfirm, children, returnFocusTo }: ConfirmDialogProps) {
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const openerRef = React.useRef<HTMLElement | null>(null);
  const running = React.useRef(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) setError(null);
  }, [open]);

  async function confirm() {
    // A ref, because a second tap can land before React disables the button.
    if (running.current) return;
    running.current = true;
    setSaving(true);
    setError(null);
    let reason: string | void | undefined;
    try {
      reason = await onConfirm();
    } catch (err) {
      console.error("[confirm]", err);
      reason = "Couldn't finish that. Try again.";
    }
    running.current = false;
    setSaving(false);
    if (reason) setError(reason);
    else onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !running.current) onClose(); }}>
      <DialogContent
        role="alertdialog"
        maxWidth="400px"
        hideClose
        {...(description ? {} : { "aria-describedby": undefined })}
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => {
          openerRef.current = returnFocusTo ?? (document.activeElement as HTMLElement | null);
          if (children) return;
          e.preventDefault();
          cancelRef.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          // Radix returns focus to its own trigger button, and there is none here.
          e.preventDefault();
          if (openerRef.current?.isConnected) openerRef.current.focus();
        }}
      >
        <div className="flex flex-col gap-3 overflow-y-auto px-6 pt-5">
          <DialogTitle className="text-base font-semibold tracking-tight text-foreground">{title}</DialogTitle>
          {description && <DialogDescription className="text-sm text-muted">{description}</DialogDescription>}
          {children}
          {error && <p role="alert" className="text-[13px] text-error">{error}</p>}
        </div>
        <div className="flex flex-wrap justify-end gap-2 px-6 py-5">
          <Button ref={cancelRef} type="button" size="lg" variant="secondary" disabled={saving} onClick={onClose}>{cancelLabel}</Button>
          <Button type="button" size="lg" variant={danger ? "danger" : "primary"} loading={saving} onClick={() => void confirm()}>{confirmLabel}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type ConfirmOptions = Pick<ConfirmDialogProps, "title" | "description" | "confirmLabel" | "cancelLabel" | "danger">;
type Ask = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = React.createContext<Ask | null>(null);

interface Question {
  id: number;
  options: ConfirmOptions;
  opener: HTMLElement | null;
}

/** Already around the whole app, in components/providers/app-providers.tsx. */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [question, setQuestion] = React.useState<Question | null>(null);
  const current = React.useRef<{ id: number; answer: (yes: boolean) => void } | null>(null);
  const opener = React.useRef<HTMLElement | null>(null);
  const nextId = React.useRef(0);

  // Each answer names its question, so the first dialog closing cannot answer the second.
  const settle = React.useCallback((id: number, yes: boolean) => {
    if (current.current?.id !== id) return;
    current.current.answer(yes);
    current.current = null;
    setQuestion(null);
  }, []);

  const ask = React.useCallback<Ask>((options) => new Promise<boolean>((resolve) => {
    // A second question while one is open counts as "no" to the first.
    current.current?.answer(false);
    const id = ++nextId.current;
    current.current = { id, answer: resolve };
    // For back-to-back questions, keep the button that started them.
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && !active.closest('[role="alertdialog"]')) opener.current = active;
    setQuestion({ id, options, opener: opener.current });
  }), []);

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      {question && (
        <ConfirmDialog
          key={question.id}
          {...question.options}
          open
          returnFocusTo={question.opener}
          onClose={() => settle(question.id, false)}
          onConfirm={() => settle(question.id, true)}
        />
      )}
    </ConfirmContext.Provider>
  );
}

/**
 *   const confirm = useConfirm();
 *   if (!(await confirm({ title: "Delete this task?", confirmLabel: "Delete task", danger: true }))) return;
 */
export function useConfirm(): Ask {
  const ask = React.useContext(ConfirmContext);
  if (!ask) throw new Error("useConfirm must be used inside ConfirmProvider");
  return ask;
}
