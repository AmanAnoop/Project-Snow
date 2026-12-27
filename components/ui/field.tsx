import * as React from "react";
import { cn } from "@/lib/utils";

const control =
  "w-full rounded-control border border-border bg-bg-raised px-3 text-sm text-foreground placeholder:text-tertiary " +
  "transition-[border-color,box-shadow] duration-fast " +
  "focus:border-[var(--color-org-text)] focus:outline-none focus:ring-2 focus:ring-[color-mix(in_srgb,var(--color-org-primary)_22%,transparent)] " +
  "disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-error";

function FieldShell({ label, required, error, hint, htmlFor, children }: { label?: string; required?: boolean; error?: string; hint?: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label htmlFor={htmlFor} className="text-xs font-medium text-muted">
          {label}
          {required && <span className="ml-1 text-error" aria-hidden>*</span>}
        </label>
      )}
      {children}
      {error ? <p className="text-xs text-error">{error}</p> : hint ? <p className="text-xs text-tertiary">{hint}</p> : null}
    </div>
  );
}

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
  icon?: React.ReactNode;
  trailing?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(({ label, error, hint, icon, trailing, className, id, ...props }, ref) => {
  const auto = React.useId();
  const fieldId = id ?? auto;
  return (
    <FieldShell label={label} required={props.required} error={error} hint={hint} htmlFor={fieldId}>
      <div className="relative">
        {icon && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-tertiary">{icon}</span>}
        <input ref={ref} id={fieldId} aria-invalid={error ? true : undefined} className={cn(control, "h-11", icon && "pl-9", trailing && "pr-9", className)} {...props} />
        {trailing && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-tertiary">{trailing}</span>}
      </div>
    </FieldShell>
  );
});
Input.displayName = "Input";

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(({ label, error, hint, className, id, ...props }, ref) => {
  const auto = React.useId();
  const fieldId = id ?? auto;
  return (
    <FieldShell label={label} required={props.required} error={error} hint={hint} htmlFor={fieldId}>
      <textarea ref={ref} id={fieldId} aria-invalid={error ? true : undefined} className={cn(control, "min-h-24 py-2.5 leading-relaxed", className)} {...props} />
    </FieldShell>
  );
});
Textarea.displayName = "Textarea";

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  options: ReadonlyArray<{ value: string; label: string; disabled?: boolean }>;
  placeholder?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(({ label, error, options, placeholder, className, id, ...props }, ref) => {
  const auto = React.useId();
  const fieldId = id ?? auto;
  return (
    <FieldShell label={label} required={props.required} error={error} htmlFor={fieldId}>
      <select ref={ref} id={fieldId} aria-invalid={error ? true : undefined} className={cn(control, "ds-select h-11 pr-9", className)} {...props}>
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
});
Select.displayName = "Select";

export function SearchInput({ value, onChange, placeholder = "Search...", className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <div className={cn("relative", className)}>
      <svg className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-tertiary" width={16} height={16} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden>
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z" />
      </svg>
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className={cn(control, "h-11 pl-9")} />
    </div>
  );
}
