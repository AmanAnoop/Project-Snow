"use client";

import * as React from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "./button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./dialog";

export interface QuickForm<T> {
  values: T;
  set: (patch: Partial<T>) => void;
  /** Go on, the same as the button. Call it after a one-tap answer. */
  next: () => void;
}

export interface QuickStep<T> {
  id: string;
  /** Said the way a person would ask it: "Who's coming?" */
  question: string;
  help?: string;
  /** Usually one field. Give a field with no label of its own an aria-label. */
  content: (form: QuickForm<T>) => React.ReactNode;
  /** Return a sentence when the answer is missing or wrong. */
  check?: (values: T) => string | undefined;
}

export interface QuickSheetProps<T> {
  open: boolean;
  onClose: () => void;
  /** "New event" */
  title: string;
  /** Sensible answers to start from. */
  initial: T;
  steps: QuickStep<T>[];
  /** Says what happens: "Publish event", not "Submit". */
  submitLabel: string;
  /**
   * The sheet waits for this, then closes. Return a sentence to stay open and
   * show why it failed. Send `clientKey` to the server as `client_key`: it is
   * the same for every try until one works. Creation endpoints must enforce
   * that key server-side before they can safely retry the same submission.
   */
  onSubmit: (values: T, meta: { clientKey: string }) => void | string | undefined | Promise<void | string | undefined>;
}

/** A second tap this soon was meant for the button that was there before. */
const SECOND_TAP_MS = 300;

/**
 * A short form from the bottom of the screen, one question at a time.
 *
 * Closing keeps the answers, so opening it again carries on. They are cleared
 * once it saves. To edit a different record, give the sheet a different `key`.
 *
 * Money, access and messages: make the last step a review of what will happen.
 */
export function QuickSheet<T extends object>({ open, onClose, title, initial, steps, submitLabel, onSubmit }: QuickSheetProps<T>) {
  const [values, setValues] = React.useState<T>(initial);
  const [index, setIndex] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  // Refs, because one tap can answer and go on before React draws again.
  const latest = React.useRef<T>(initial);
  const at = React.useRef(0);
  const running = React.useRef(false);
  const movedAt = React.useRef(0);
  const clientKey = React.useRef<string | null>(null);
  const body = React.useRef<HTMLDivElement>(null);
  const heading = React.useRef<HTMLHeadingElement>(null);
  const questionId = React.useId();
  const errorId = React.useId();

  const step = steps[Math.min(index, steps.length - 1)];
  const last = index >= steps.length - 1;

  const focusAnswer = React.useCallback(() => {
    // Not a search box: the phone keyboard would cover the faces above it.
    const field = body.current?.querySelector<HTMLElement>("input:not([type=hidden]):not([type=search]):not(:disabled), textarea:not(:disabled), select:not(:disabled)");
    (field ?? heading.current)?.focus();
  }, []);

  const shownStep = React.useRef(index);
  React.useEffect(() => {
    if (shownStep.current === index) return;
    shownStep.current = index;
    if (open) focusAnswer();
  }, [index, open, focusAnswer]);

  function goTo(target: number) {
    at.current = target;
    movedAt.current = Date.now();
    setError(null);
    setIndex(target);
  }

  function set(patch: Partial<T>) {
    if (running.current) return;
    latest.current = { ...latest.current, ...patch };
    setValues(latest.current);
    setError(null);
  }

  async function advance(from: number) {
    // `from` names the question that was answered, so a double tap cannot skip one.
    if (running.current || at.current !== from) return;
    const review = body.current?.querySelector<HTMLButtonElement>("[data-review-required]");
    if (review) {
      review.focus();
      return;
    }
    const problem = steps[from].check?.(latest.current);
    if (problem) {
      setError(problem);
      return;
    }
    if (from < steps.length - 1) {
      goTo(from + 1);
      return;
    }
    running.current = true;
    setSaving(true);
    setError(null);
    clientKey.current ??= crypto.randomUUID();
    let reason: string | void | undefined;
    try {
      reason = await onSubmit(latest.current, { clientKey: clientKey.current });
    } catch (err) {
      console.error("[quick-sheet]", err);
      reason = "Couldn't save that. Try again.";
    }
    running.current = false;
    setSaving(false);
    if (reason) {
      setError(reason);
      return;
    }
    clientKey.current = null;
    latest.current = initial;
    setValues(initial);
    goTo(0);
    onClose();
  }

  if (!step) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !running.current) onClose(); }}>
      <DialogContent
        maxWidth="440px"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          focusAnswer();
        }}
      >
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          aria-busy={saving || undefined}
          onClickCapture={(e) => {
            // The rest of a double tap must not answer the next question or send the form.
            if (Date.now() - movedAt.current >= SECOND_TAP_MS) return;
            e.preventDefault();
            e.stopPropagation();
          }}
          onSubmit={(e) => {
            e.preventDefault();
            // A form inside a sheet inside another form must not submit both.
            e.stopPropagation();
            void advance(index);
          }}
        >
          <div className="flex min-h-14 items-center gap-1 pl-3 pr-16">
            {index > 0 ? (
              <button type="button" disabled={saving} onClick={() => goTo(index - 1)} aria-label="Back" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-bg-subtle disabled:opacity-50">
                <ArrowLeft size={18} aria-hidden />
              </button>
            ) : <span className="w-3" aria-hidden />}
            <DialogTitle className="min-w-0 truncate text-[13px] font-medium text-muted">{title}</DialogTitle>
            {steps.length > 1 && <DialogDescription className="ml-auto shrink-0 text-xs text-tertiary">{index + 1} of {steps.length}</DialogDescription>}
            {steps.length === 1 && <DialogDescription className="sr-only">{step.question}</DialogDescription>}
          </div>
          <div ref={body} role="group" aria-labelledby={questionId} aria-describedby={error ? errorId : undefined} className="min-h-0 flex-1 overflow-y-auto px-6 pb-2 pt-1">
            <h3 ref={heading} id={questionId} tabIndex={-1} className="text-xl font-semibold tracking-tight text-foreground outline-none">{step.question}</h3>
            {step.help && <p className="mt-1 text-[13px] text-muted">{step.help}</p>}
            <div key={step.id} className="mt-4">
              {step.content({ values, set, next: () => void advance(index) })}
            </div>
          </div>
          <div className="flex flex-col gap-2 px-6 pt-3" style={{ paddingBottom: "calc(20px + env(safe-area-inset-bottom, 0px))" }}>
            {error && <p id={errorId} role="alert" className="text-[13px] text-error">{error}</p>}
            <Button type="submit" size="lg" loading={saving} className="w-full">{last ? submitLabel : "Next"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface QuickChoicesProps<V extends string> {
  /** The question, for screen readers. */
  label: string;
  value: V | null | undefined;
  options: Array<{ value: V; label: string; detail?: string }>;
  onChange: (value: V) => void;
}

/** Big one-tap answers for a quick sheet: `onChange={(v) => { set({ type: v }); next(); }}`. */
export function QuickChoices<V extends string>({ label, value, options, onChange }: QuickChoicesProps<V>) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2">
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(option.value)}
            className={`flex min-h-12 w-full flex-col items-start justify-center rounded-control border px-4 py-2 text-left transition-colors duration-fast hover:bg-bg-subtle ${on ? "border-foreground bg-bg-subtle" : "border-border"}`}
          >
            <span className="text-sm font-medium text-foreground">{option.label}</span>
            {option.detail && <span className="text-xs text-muted">{option.detail}</span>}
          </button>
        );
      })}
    </div>
  );
}
