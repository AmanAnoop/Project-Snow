import * as React from "react";
import { cn } from "@/lib/utils";
import { Skeleton } from "./feedback";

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
