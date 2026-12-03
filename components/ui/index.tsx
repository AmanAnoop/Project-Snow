import * as React from "react";
import { MoreHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/* ── Button ─────────────────────────────────────────────── */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "outline";
export type ButtonSize = "sm" | "md" | "lg";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
}

const btnVariantClass: Record<ButtonVariant, string> = {
  primary: "ds-btn-primary",
  secondary: "ds-btn-secondary",
  ghost: "ds-btn-ghost",
  danger: "ds-btn-danger",
  outline: "ds-btn-secondary",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "primary", size = "md", loading, icon, children, className, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(
        "ds-btn",
        btnVariantClass[variant],
        size === "sm" && "h-8 text-xs",
        size === "lg" && "h-11 px-6",
        className,
      )}
      disabled={props.disabled || loading}
      {...props}
    >
      {loading ? (
        <span className="ds-skeleton" style={{ width: 16, height: 16, borderRadius: "50%" }} aria-hidden />
      ) : (
        icon
      )}
      {children}
    </button>
  ),
);
Button.displayName = "Button";

/* ── Badge ──────────────────────────────────────────────── */
type BadgeColor =
  | "green" | "red" | "yellow" | "blue" | "purple"
  | "orange" | "gray" | "emerald" | "pink" | "indigo";

interface BadgeProps {
  label: string;
  color?: BadgeColor;
  dot?: boolean;
  className?: string;
}

const badgeClass: Record<BadgeColor, string> = {
  green: "ds-badge-paid",
  emerald: "ds-badge-paid",
  red: "ds-badge-error",
  yellow: "ds-badge-unpaid",
  orange: "ds-badge-unpaid",
  blue: "ds-badge-new",
  indigo: "ds-badge-new",
  purple: "ds-badge-active",
  pink: "ds-badge-neutral",
  gray: "ds-badge-inactive",
};

export function Badge({ label, color = "gray", dot, className }: BadgeProps) {
  return (
    <span className={cn("ds-badge", badgeClass[color], className)}>
      {dot && (
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: "currentColor",
            marginRight: 4,
          }}
          aria-hidden
        />
      )}
      {label}
    </span>
  );
}

/* ── Card ───────────────────────────────────────────────── */
interface CardProps {
  className?: string;
  children: React.ReactNode;
  padding?: "none" | "sm" | "md" | "lg";
  onClick?: () => void;
}

export function Card({ className, children, padding = "md", onClick }: CardProps) {
  const pad =
    padding === "none" ? { padding: 0 } :
    padding === "sm" ? { padding: "16px" } :
    padding === "lg" ? { padding: "24px 32px" } : undefined;

  return (
    <div
      onClick={onClick}
      className={cn("ds-card", onClick && "cursor-pointer", className)}
      style={pad}
    >
      {children}
    </div>
  );
}

interface CardHeaderProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
}

export function CardHeader({ title, description, action, icon, className }: CardHeaderProps) {
  return (
    <div className={cn("flex items-start justify-between gap-4", className)} style={{ marginBottom: icon ? 12 : 0 }}>
      <div className="flex items-start gap-3">
        {icon && (
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 6,
              background: "var(--color-bg-subtle)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--color-text-secondary)",
            }}
          >
            {icon}
          </div>
        )}
        <div className="ds-card-header-block" style={{ flex: 1, minWidth: 0 }}>
          <div className="ds-card-header">{title}</div>
          {description && <p className="type-small" style={{ margin: "4px 0 0" }}>{description}</p>}
        </div>
      </div>
      {action && <div style={{ flexShrink: 0 }}>{action}</div>}
    </div>
  );
}

/* ── Input ──────────────────────────────────────────────── */
interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
  icon?: React.ReactNode;
  trailing?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, hint, icon, trailing, className, ...props }, ref) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {label && (
        <label className="ds-label">
          {label}
          {props.required && <span style={{ color: "var(--color-error)", marginLeft: 4 }}>*</span>}
        </label>
      )}
      <div style={{ position: "relative" }}>
        {icon && (
          <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-tertiary)" }}>
            {icon}
          </span>
        )}
        <input
          ref={ref}
          className={cn("ds-input", className)}
          style={{ paddingLeft: icon ? 36 : undefined, paddingRight: trailing ? 36 : undefined, minHeight: 44 }}
          {...props}
        />
        {trailing && (
          <span style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-tertiary)" }}>
            {trailing}
          </span>
        )}
      </div>
      {error && <p className="type-small" style={{ color: "var(--color-error)", margin: 0 }}>{error}</p>}
      {hint && !error && <p className="type-small" style={{ margin: 0 }}>{hint}</p>}
    </div>
  ),
);
Input.displayName = "Input";

/* ── Textarea ───────────────────────────────────────────── */
interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, error, hint, className, ...props }, ref) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {label && (
        <label className="ds-label">
          {label}
          {props.required && <span style={{ color: "var(--color-error)", marginLeft: 4 }}>*</span>}
        </label>
      )}
      <textarea ref={ref} className={cn("ds-input ds-textarea", className)} {...props} />
      {error && <p className="type-small" style={{ color: "var(--color-error)", margin: 0 }}>{error}</p>}
      {hint && !error && <p className="type-small" style={{ margin: 0 }}>{hint}</p>}
    </div>
  ),
);
Textarea.displayName = "Textarea";

/* ── Select ─────────────────────────────────────────────── */
interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, error, options, placeholder, className, ...props }, ref) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {label && <label className="ds-label">{label}</label>}
      <select ref={ref} className={cn("ds-input ds-select", className)} style={{ minHeight: 44 }} {...props}>
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>{opt.label}</option>
        ))}
      </select>
      {error && <p className="type-small" style={{ color: "var(--color-error)", margin: 0 }}>{error}</p>}
    </div>
  ),
);
Select.displayName = "Select";

/* ── Avatar ─────────────────────────────────────────────── */
interface AvatarProps {
  name: string;
  src?: string | null;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  className?: string;
  /** On dark sidebar/chrome — light initials on subtle surface */
  variant?: "default" | "chrome";
}

const avatarSizes = { xs: 24, sm: 32, md: 40, lg: 48, xl: 64 };

export function Avatar({ name, src, size = "md", className, variant = "default" }: AvatarProps) {
  const px = avatarSizes[size];
  const initStr = name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);

  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={name.trim() || "User avatar"}
        width={px}
        height={px}
        className={cn(className)}
        style={{ width: px, height: px, borderRadius: "50%", objectFit: "cover", flexShrink: 0 }}
      />
    );
  }

  const initialsStyle =
    variant === "chrome"
      ? {
          background: "rgba(255,255,255,0.12)",
          color: "var(--color-text-inverse)",
        }
      : {
          background: "var(--color-org-primary)",
          color: "var(--color-text-on-brand)",
        };

  return (
    <div
      className={cn(className)}
      style={{
        width: px,
        height: px,
        borderRadius: "50%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: px * 0.35,
        fontWeight: 600,
        flexShrink: 0,
        ...initialsStyle,
      }}
    >
      {initStr}
    </div>
  );
}

/* ── Member identity (avatar + name) ───────────────────── */
interface MemberIdentityProps {
  name: string;
  src?: string | null;
  subtitle?: string;
  size?: AvatarProps["size"];
  avatarVariant?: AvatarProps["variant"];
  className?: string;
}

export function MemberIdentity({
  name,
  src,
  subtitle,
  size = "sm",
  avatarVariant = "default",
  className,
}: MemberIdentityProps) {
  return (
    <div className={cn("ds-member-identity", className)}>
      <Avatar name={name} src={src} size={size} variant={avatarVariant} />
      <div className="ds-member-identity-text">
        <p className="ds-member-identity-name">{name}</p>
        {subtitle && <p className="ds-member-identity-meta">{subtitle}</p>}
      </div>
    </div>
  );
}

/* ── Action menu (dropdown) ───────────────────────────── */
interface ActionMenuItem {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

export function ActionMenu({
  label,
  items,
  className,
  variant = "primary",
}: {
  label: string;
  items: ActionMenuItem[];
  className?: string;
  variant?: "primary" | "secondary";
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant={variant} className={className} icon={<MoreHorizontal size={14} aria-hidden />}>
          {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {items.map((item) => (
          <DropdownMenuItem key={item.label} disabled={item.disabled} onSelect={() => item.onClick()}>
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ── Skeleton ───────────────────────────────────────────── */
export function Skeleton({
  className,
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  return <div className={cn("ds-skeleton", className)} style={style} aria-hidden />;
}

/* ── Stat Card ──────────────────────────────────────────── */
interface StatCardProps {
  title: string;
  value: string | number;
  delta?: string;
  deltaType?: "up" | "down" | "neutral";
  icon?: React.ReactNode;
  className?: string;
  accent?: boolean;
}

export function StatCard({ title, value, delta, deltaType = "neutral", icon, className, accent }: StatCardProps) {
  const trendColor =
    deltaType === "up" ? "var(--color-success)" :
    deltaType === "down" ? "var(--color-error)" :
    "var(--color-text-secondary";

  return (
    <div className={cn("ds-stat-card", accent && "ds-stat-card-accent", className)}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <p className="ds-stat-label">{title}</p>
        {icon && <span style={{ color: "var(--color-text-tertiary)" }}>{icon}</span>}
      </div>
      <p className="ds-stat-value">{value}</p>
      {delta && (
        <span
          className="ds-badge"
          style={{
            marginTop: 8,
            background: "var(--color-bg-subtle)",
            color: trendColor,
          }}
        >
          {delta}
        </span>
      )}
    </div>
  );
}

/* ── Table ──────────────────────────────────────────────── */
interface Column<T> {
  key: string;
  header: string;
  render?: (row: T) => React.ReactNode;
  className?: string;
  numeric?: boolean;
  /** Hide this field on mobile card layout */
  hideOnMobile?: boolean;
  /** Use as card title on mobile (defaults to first column) */
  mobilePrimary?: boolean;
}

interface TableProps<T extends Record<string, unknown>> {
  columns: Column<T>[];
  data: T[];
  onRowClick?: (row: T) => void;
  emptyMessage?: string;
  loading?: boolean;
  /** Row key for React lists */
  rowKey?: (row: T, index: number) => string;
  /**
   * Phone layout as one compact row per record instead of a card per record.
   * Return the row's content; the Table supplies the click target and divider.
   */
  mobileRow?: (row: T) => React.ReactNode;
}

function TableMobileCards<T extends Record<string, unknown>>({
  columns,
  data,
  onRowClick,
  emptyMessage,
  loading,
  rowKey,
  mobileRow,
}: TableProps<T>) {
  const primaryCol = columns.find((c) => c.mobilePrimary) ?? columns[0];
  const detailCols = columns.filter((c) => c.key !== primaryCol.key && !c.hideOnMobile);

  if (loading) {
    return (
      <div className="ds-table-mobile">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="ds-table-card">
            <Skeleton className="h-5 w-2/3 mb-3" />
            <Skeleton className="h-3 w-full mb-2" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        ))}
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className="ds-table-mobile">
        <p className="type-small" style={{ textAlign: "center", padding: 32, color: "var(--color-text-secondary)" }}>
          {emptyMessage}
        </p>
      </div>
    );
  }

  if (mobileRow) {
    return (
      <ul className="ds-table-mobile ds-row-list">
        {data.map((row, i) => {
          const key = rowKey?.(row, i) ?? String((row as { id?: string }).id ?? i);
          return (
            <li key={key}>
              {onRowClick ? (
                <button type="button" className="ds-row-list-item" onClick={() => onRowClick(row)}>
                  {mobileRow(row)}
                </button>
              ) : (
                <div className="ds-row-list-item">{mobileRow(row)}</div>
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="ds-table-mobile">
      {data.map((row, i) => {
        const key = rowKey?.(row, i) ?? String((row as { id?: string }).id ?? i);
        const clickable = Boolean(onRowClick);
        return (
          <div
            key={key}
            className={cn("ds-table-card", clickable && "ds-table-card-clickable")}
            role={clickable ? "button" : undefined}
            tabIndex={clickable ? 0 : undefined}
            onClick={() => onRowClick?.(row)}
            onKeyDown={(e) => {
              if (clickable && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                onRowClick?.(row);
              }
            }}
          >
            <div className="ds-table-card-primary">
              {primaryCol.render ? primaryCol.render(row) : String(row[primaryCol.key] ?? "")}
            </div>
            {detailCols.map((col) => (
              <div key={col.key} className="ds-table-card-row">
                <span className="ds-table-card-label">{col.header}</span>
                <span style={{ textAlign: col.numeric ? "right" : undefined, minWidth: 0 }}>
                  {col.render ? col.render(row) : String(row[col.key] ?? "")}
                </span>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

export function Table<T extends Record<string, unknown>>({
  columns,
  data,
  onRowClick,
  emptyMessage = "No records found.",
  loading,
  rowKey,
  mobileRow,
}: TableProps<T>) {
  const desktopBody = loading ? (
    Array.from({ length: 4 }).map((_, i) => (
      <tr key={i}>
        {columns.map((col) => (
          <td key={col.key}>
            <Skeleton style={{ height: 16, width: "100%" }} />
          </td>
        ))}
      </tr>
    ))
  ) : data.length === 0 ? (
    <tr>
      <td colSpan={columns.length} style={{ textAlign: "center", padding: 48, color: "var(--color-text-secondary)" }}>
        {emptyMessage}
      </td>
    </tr>
  ) : (
    data.map((row, i) => {
      const key = rowKey?.(row, i) ?? String((row as { id?: string }).id ?? i);
      return (
        <tr
          key={key}
          style={{ cursor: onRowClick ? "pointer" : undefined }}
          onClick={() => onRowClick?.(row)}
          tabIndex={onRowClick ? 0 : undefined}
          onKeyDown={(e) => {
            if (onRowClick && e.key === "Enter") onRowClick(row);
          }}
        >
          {columns.map((col) => (
            <td key={col.key} className={col.numeric ? "ds-td-num" : undefined}>
              {col.render ? col.render(row) : String(row[col.key] ?? "")}
            </td>
          ))}
        </tr>
      );
    })
  );

  return (
    <>
      <TableMobileCards
        columns={columns}
        data={data}
        onRowClick={onRowClick}
        emptyMessage={emptyMessage}
        loading={loading}
        rowKey={rowKey}
        mobileRow={mobileRow}
      />
      <div className="ds-table-desktop ds-table-wrap">
        <table className="ds-table">
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key} className={col.numeric ? "text-right" : undefined} style={col.numeric ? { textAlign: "right" } : undefined}>
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{desktopBody}</tbody>
        </table>
      </div>
    </>
  );
}

/** Full-page loading placeholder — header + stat grid + content blocks */
export function PageSkeleton({
  stats = 4,
  rows = 3,
  className,
}: {
  stats?: number;
  rows?: number;
  className?: string;
}) {
  return (
    <div className={cn("ds-page-skeleton", className)} aria-busy="true" aria-label="Loading page">
      <div className="ds-page-skeleton-header">
        <Skeleton style={{ height: 12, width: 120 }} />
        <Skeleton style={{ height: 28, width: "min(280px, 70%)" }} />
        <Skeleton style={{ height: 14, width: "min(360px, 85%)" }} />
      </div>
      {stats > 0 && (
        <div className="ds-stat-grid">
          {Array.from({ length: stats }).map((_, i) => (
            <div key={i} className="ds-stat-card">
              <Skeleton style={{ height: 12, width: 80, marginBottom: 12 }} />
              <Skeleton style={{ height: 32, width: 64 }} />
            </div>
          ))}
        </div>
      )}
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="ds-card" style={{ padding: 20 }}>
          <Skeleton style={{ height: 14, width: "40%", marginBottom: 16 }} />
          <Skeleton style={{ height: 12, width: "100%", marginBottom: 8 }} />
          <Skeleton style={{ height: 12, width: "75%" }} />
        </div>
      ))}
    </div>
  );
}

/* ── Modal ──────────────────────────────────────────────── */
interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
}

const modalMax: Record<string, string> = {
  sm: "400px",
  md: "520px",
  lg: "640px",
  xl: "960px",
};

export function Modal({ open, onClose, title, description, children, footer, size = "md" }: ModalProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent maxWidth={modalMax[size]}>
        <div style={{ padding: "20px 56px 16px 24px", borderBottom: "1px solid var(--color-border)" }}>
          <DialogTitle className="type-h2" style={{ margin: 0 }}>{title}</DialogTitle>
          {description
            ? <DialogDescription className="type-small" style={{ margin: "8px 0 0" }}>{description}</DialogDescription>
            : <DialogDescription className="sr-only">{title}</DialogDescription>}
        </div>
        <div style={{ padding: "20px 24px", overflowY: "auto", flex: 1 }}>{children}</div>
        {footer && (
          <div style={{ padding: "16px 24px", borderTop: "1px solid var(--color-border)", display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
            {footer}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ── Empty State ────────────────────────────────────────── */
interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn("ds-empty", className)}>
      {icon && <div className="ds-empty-icon">{icon}</div>}
      <h3 className="ds-empty-title">{title}</h3>
      {description && <p className="ds-empty-desc">{description}</p>}
      {action && <div style={{ marginTop: 16 }}>{action}</div>}
    </div>
  );
}

/* ── Progress Bar ───────────────────────────────────────── */
interface ProgressBarProps {
  value: number;
  max?: number;
  color?: "green" | "blue" | "yellow" | "red" | "purple";
  size?: "sm" | "md";
  label?: string;
  className?: string;
}

export function ProgressBar({ value, max = 100, size = "sm", label, className }: ProgressBarProps) {
  const pct = Math.min(100, Math.round((value / max) * 100));
  return (
    <div className={className} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {label && (
        <div className="type-small" style={{ display: "flex", justifyContent: "space-between" }}>
          <span>{label}</span>
          <span className="type-mono">{pct}%</span>
        </div>
      )}
      <div style={{ height: size === "sm" ? 6 : 10, borderRadius: 4, background: "var(--color-bg-subtle)", overflow: "hidden" }}>
        <div
          style={{
            height: "100%",
            width: `${pct}%`,
            borderRadius: 4,
            background: "var(--color-org-primary)",
            transition: "width 120ms ease",
          }}
        />
      </div>
    </div>
  );
}

/* ── Tabs ───────────────────────────────────────────────── */
interface TabsProps {
  tabs: Array<{ id: string; label: string; count?: number }>;
  active: string;
  onChange: (id: string) => void;
  className?: string;
}

export function Tabs({ tabs, active, onChange, className }: TabsProps) {
  return (
    <div className={className} style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--color-border)" }}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => onChange(tab.id)}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "8px 12px",
            marginBottom: -1,
            fontSize: 13,
            fontWeight: 500,
            background: "none",
            border: "none",
            borderBottom: active === tab.id ? "2px solid var(--color-org-primary)" : "2px solid transparent",
            color: active === tab.id ? "var(--color-org-primary)" : "var(--color-text-secondary)",
            cursor: "pointer",
            transition: "color 120ms ease, border-color 120ms ease",
          }}
        >
          {tab.label}
          {tab.count !== undefined && (
            <span className="ds-badge ds-badge-inactive">{tab.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

/* ── Search Input ───────────────────────────────────────── */
export function SearchInput({
  value,
  onChange,
  placeholder = "Search...",
  className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={className} style={{ position: "relative" }}>
      <svg
        style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-tertiary)" }}
        width={16}
        height={16}
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2}
        aria-hidden
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z" />
      </svg>
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="ds-input"
        style={{ paddingLeft: 36, minHeight: 44 }}
        aria-label={placeholder}
      />
    </div>
  );
}

/* ── Page Header ────────────────────────────────────────── */
interface PageHeaderProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
  breadcrumb?: string;
  orgLabel?: string;
  className?: string;
}

export function PageHeader({ title, description, action, breadcrumb, orgLabel, className }: PageHeaderProps) {
  return (
    <header className={cn("ds-page-header", className)}>
      <div>
        {breadcrumb && <p className="type-small" style={{ margin: "0 0 8px" }}>{breadcrumb}</p>}
        {orgLabel && <p className="ds-page-header-org">{orgLabel}</p>}
        <h1 className="type-h1" style={{ margin: 0 }}>{title}</h1>
        {description && <p className="type-body" style={{ margin: "8px 0 0", color: "var(--color-text-secondary)" }}>{description}</p>}
      </div>
      {action && <div className="ds-page-header-actions">{action}</div>}
    </header>
  );
}

/** @deprecated Use Skeleton for loading states */
export function Spinner({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const px = size === "sm" ? 16 : size === "lg" ? 32 : 24;
  return (
    <span
      className="ds-skeleton"
      style={{ width: px, height: px, borderRadius: "50%", display: "inline-block" }}
      role="status"
      aria-label="Loading"
    />
  );
}

/* ── Alert ──────────────────────────────────────────────── */
interface AlertProps {
  type?: "info" | "success" | "warning" | "error";
  title: string;
  description?: string;
  className?: string;
}

const alertTypeClass: Record<string, string> = {
  info: "ds-alert-info",
  success: "ds-alert-success",
  warning: "ds-alert-warning",
  error: "ds-alert-error",
};

export function Alert({ type = "info", title, description, className }: AlertProps) {
  return (
    <div className={cn("ds-alert", alertTypeClass[type], className)} role="alert">
      <p className="type-h2" style={{ margin: 0, fontSize: 14 }}>{title}</p>
      {description && <p className="type-small" style={{ margin: "8px 0 0" }}>{description}</p>}
    </div>
  );
}
