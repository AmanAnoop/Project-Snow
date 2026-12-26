"use client";

import * as React from "react";
import { cn, formatCurrency } from "@/lib/utils";
import { Input } from "./field";

interface NumberSlot { id: string; kind: "number"; label: string; min?: number; max?: number; /** ["day", "days"] */ unit?: [string, string]; quick?: number[] }
/** Dollars, up to two decimals. */
interface MoneySlot { id: string; kind: "money"; label: string; min?: number; max?: number; quick?: number[] }
interface ChoiceSlot { id: string; kind: "choice"; label: string; options: Array<{ value: string; label: string }> }

export type SentenceSlot = NumberSlot | MoneySlot | ChoiceSlot;
/** Plain words and the values inside them. */
export type SentencePart = string | SentenceSlot;
export type SentenceValues = Record<string, string | number>;

export interface SentenceEditorProps {
  parts: SentencePart[];
  values: SentenceValues;
  /** Only ever called with values that pass the limits. */
  onChange: (values: SentenceValues) => void;
  disabled?: boolean;
  className?: string;
}

function slotText(slot: SentenceSlot, value: string | number | undefined): string {
  if (value === undefined || value === "") return `choose ${slot.label.toLowerCase()}`;
  if (slot.kind === "choice") return slot.options.find((o) => o.value === value)?.label ?? `choose ${slot.label.toLowerCase()}`;
  if (slot.kind === "money") return formatCurrency(Number(value));
  return slot.unit ? `${value} ${Number(value) === 1 ? slot.unit[0] : slot.unit[1]}` : String(value);
}

/** The rule as plain text, for a review, a log or a screen reader. */
export function sentenceText(parts: SentencePart[], values: SentenceValues): string {
  return parts.map((part) => (typeof part === "string" ? part : slotText(part, values[part.id]))).join("");
}

export function readSlot(slot: NumberSlot | MoneySlot, text: string): { value: number } | { error: string } {
  const amount = text.trim();
  const valid = slot.kind === "money"
    ? /^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(amount)
    : /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(amount);
  const value = Number(amount.replace(/^\$/, "").replace(/,/g, ""));
  if (!valid || !Number.isFinite(value)) {
    return { error: slot.kind === "money" ? "Enter an amount, such as 25 or 25.50." : "Enter a whole number." };
  }
  const say = (n: number) => slotText(slot, n);
  const min = slot.min ?? 0;
  if (value < min) return { error: `The least is ${say(min)}.` };
  if (slot.max !== undefined && value > slot.max) return { error: `The most is ${say(slot.max)}.` };
  return { value };
}

/**
 * A rule that reads as a sentence with tappable values.
 *
 *   <SentenceEditor values={rule} onChange={setRule} parts={[
 *     "Members who owe ", { id: "amount", kind: "money", label: "Amount", min: 1 },
 *     " for ", { id: "days", kind: "number", label: "Days", unit: ["day", "days"], quick: [7, 14, 30] },
 *     " can't ", { id: "what", kind: "choice", label: "What", options }, ".",
 *   ]} />
 */
export function SentenceEditor({ parts, values, onChange, disabled, className }: SentenceEditorProps) {
  const [openId, setOpenId] = React.useState<string | null>(null);
  const panelId = React.useId();
  const buttons = React.useRef(new Map<string, HTMLButtonElement>());
  const open = parts.find((p): p is SentenceSlot => typeof p !== "string" && p.id === openId);

  function close() {
    if (openId) buttons.current.get(openId)?.focus();
    setOpenId(null);
  }

  return (
    <div className={className}>
      <p className="text-lg leading-[2.4] text-foreground">
        {parts.map((part, i) => {
          if (typeof part === "string") return <React.Fragment key={i}>{part}</React.Fragment>;
          const text = slotText(part, values[part.id]);
          return (
            <button
              key={part.id}
              ref={(el) => { if (el) buttons.current.set(part.id, el); else buttons.current.delete(part.id); }}
              type="button"
              disabled={disabled}
              aria-expanded={openId === part.id}
              aria-controls={openId === part.id ? panelId : undefined}
              aria-label={`${part.label}: ${text}. Change`}
              onClick={() => setOpenId(openId === part.id ? null : part.id)}
              className={cn(
                // The invisible edge makes it 44px tall to a thumb without moving the lines apart.
                "relative inline rounded-sm px-1 py-1 text-left font-semibold leading-tight underline decoration-2 underline-offset-4 transition-colors duration-fast before:absolute before:-inset-y-2 before:inset-x-0 before:content-[''] hover:bg-bg-subtle disabled:no-underline",
                openId === part.id ? "bg-bg-subtle decoration-foreground" : "decoration-[var(--color-org-text)]",
              )}
            >
              {text}
            </button>
          );
        })}
      </p>
      {open && !disabled && (
        <div
          id={panelId}
          role="group"
          aria-label={open.label}
          className="mt-3 rounded-card border border-border bg-bg-raised p-4"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            // Closes this value, not the sheet around it.
            e.stopPropagation();
            close();
          }}
        >
          {open.kind === "choice" ? (
            <div className="flex flex-col gap-1">
              {open.options.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  autoFocus={option.value === values[open.id]}
                  aria-pressed={option.value === values[open.id]}
                  onClick={() => { onChange({ ...values, [open.id]: option.value }); close(); }}
                  className={cn("flex min-h-11 items-center rounded-control px-3 text-left text-sm hover:bg-bg-subtle", option.value === values[open.id] ? "bg-bg-subtle font-semibold" : "")}
                >
                  {option.label}
                </button>
              ))}
            </div>
          ) : (
            <NumberPanel key={open.id} slot={open} value={values[open.id]} onValue={(value) => onChange({ ...values, [open.id]: value })} onDone={close} />
          )}
        </div>
      )}
    </div>
  );
}

function NumberPanel({ slot, value, onValue, onDone }: { slot: NumberSlot | MoneySlot; value: string | number | undefined; onValue: (value: number) => void; onDone: () => void }) {
  const [text, setText] = React.useState(value === undefined ? "" : String(value));
  const [error, setError] = React.useState<string | undefined>();

  function read(next: string) {
    setText(next);
    const result = readSlot(slot, next);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setError(undefined);
    onValue(result.value);
  }

  return (
    <div className="flex flex-col gap-3">
      <Input
        autoFocus
        label={slot.label}
        inputMode={slot.kind === "money" ? "decimal" : "numeric"}
        value={text}
        error={error}
        icon={slot.kind === "money" ? "$" : undefined}
        onChange={(e) => read(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (!error) onDone();
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        {slot.quick?.map((n) => (
          <button key={n} type="button" onClick={() => { read(String(n)); onDone(); }} className="min-h-11 rounded-full border border-border px-4 text-[13px] font-medium hover:bg-bg-subtle">{slotText(slot, n)}</button>
        ))}
        <button type="button" onClick={onDone} className="ml-auto min-h-11 px-3 text-[13px] font-semibold text-foreground underline underline-offset-4">Done</button>
      </div>
      {error && <p className="text-xs text-muted">The rule still says {slotText(slot, value)}.</p>}
    </div>
  );
}
