"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui";
import type { Event } from "@/types";
import { useOrg } from "@/hooks/use-org";
import { addDaysToKey, dateKeyInZone, formatInZone, todayInZone, weekdayOfKey } from "@/lib/datetime";

export function EventsCalendarGrid({
  events,
  selectedDate,
  onSelectDate,
}: {
  events: Event[];
  selectedDate: string | null;
  onSelectDate: (dateStr: string | null) => void;
}) {
  const [monthOffset, setMonthOffset] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);
  // Day to focus after a month change caused by arrow keys.
  const [pendingFocus, setPendingFocus] = useState<string | null>(null);
  const { orgTimeZone } = useOrg();
  // "Today" and each event's day are the chapter's calendar days, not UTC's
  // and not the browser's.
  const today = todayInZone(orgTimeZone);

  const { monthLabel, weeks, eventsByDate } = useMemo(() => {
    const [ty, tm] = today.split("-").map(Number);
    const monthIndex = ty * 12 + (tm - 1) + monthOffset;
    const year = Math.floor(monthIndex / 12);
    const month = monthIndex % 12;
    const firstKey = `${year}-${String(month + 1).padStart(2, "0")}-01`;
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const startPad = weekdayOfKey(firstKey);

    const cells: Array<{ dateStr: string; inMonth: boolean }> = [];
    for (let i = startPad; i > 0; i--) cells.push({ dateStr: addDaysToKey(firstKey, -i), inMonth: false });
    for (let d = 0; d < daysInMonth; d++) cells.push({ dateStr: addDaysToKey(firstKey, d), inMonth: true });
    while (cells.length % 7 !== 0) {
      cells.push({ dateStr: addDaysToKey(cells[cells.length - 1].dateStr, 1), inMonth: false });
    }

    const weeks: Array<Array<{ dateStr: string; inMonth: boolean }>> = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

    const eventsByDate = new Map<string, Event[]>();
    for (const e of events) {
      const key = dateKeyInZone(e.starts_at, orgTimeZone);
      if (!eventsByDate.has(key)) eventsByDate.set(key, []);
      eventsByDate.get(key)!.push(e);
    }

    return {
      monthLabel: formatInZone(firstKey, "monthYear"),
      weeks,
      eventsByDate,
    };
  }, [events, monthOffset, today, orgTimeZone]);

  const visible = new Set(weeks.flat().map((c) => c.dateStr));
  const inMonthKeys = weeks.flat().filter((c) => c.inMonth).map((c) => c.dateStr);
  // One tab stop for the whole grid: the selected day, else today, else the 1st.
  const tabStop =
    (selectedDate && inMonthKeys.includes(selectedDate) && selectedDate) ||
    (inMonthKeys.includes(today) && today) ||
    inMonthKeys[0];

  function focusDay(key: string) {
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${key}"]`)?.focus();
  }

  useEffect(() => {
    if (!pendingFocus) return;
    if (!weeks.some((w) => w.some((c) => c.dateStr === pendingFocus))) return;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${pendingFocus}"]`)?.focus();
    setPendingFocus(null);
  }, [pendingFocus, weeks]);

  function onGridKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const from = (e.target as HTMLElement).dataset.date;
    if (!from) return;
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let target: string | null = null;
    if (e.key in step) target = addDaysToKey(from, step[e.key]);
    else if (e.key === "Home") target = addDaysToKey(from, -weekdayOfKey(from));
    else if (e.key === "End") target = addDaysToKey(from, 6 - weekdayOfKey(from));
    else if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      const delta = e.key === "PageUp" ? -1 : 1;
      setMonthOffset((m) => m + delta);
      const [y, m, d] = from.split("-").map(Number);
      const idx = y * 12 + (m - 1) + delta;
      const ny = Math.floor(idx / 12);
      const nm = idx % 12;
      const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
      setPendingFocus(`${ny}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`);
      return;
    }
    if (!target) return;
    e.preventDefault();
    if (visible.has(target)) focusDay(target);
    else {
      setMonthOffset((m) => m + (target! < from ? -1 : 1));
      setPendingFocus(target);
    }
  }

  return (
    <div className="rounded-xl border border-border overflow-hidden bg-card">
      <div className="flex items-center justify-between px-4 py-3 border-b border-border">
        <Button variant="ghost" size="sm" icon={<ChevronLeft size={16} />} onClick={() => setMonthOffset((m) => m - 1)} aria-label="Previous month" />
        <p className="font-display text-lg font-semibold text-foreground">{monthLabel}</p>
        <Button variant="ghost" size="sm" icon={<ChevronRight size={16} />} onClick={() => setMonthOffset((m) => m + 1)} aria-label="Next month" />
      </div>

      <div className="grid grid-cols-7 border-b border-border bg-surface-1">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
          <div key={d} className="text-center text-[11px] font-medium text-muted-foreground py-2">
            {d}
          </div>
        ))}
      </div>

      <div
        ref={gridRef}
        className="divide-y divide-border"
        role="group"
        aria-label={`${monthLabel}. Use arrow keys to move between days, Page Up and Page Down to change month.`}
        onKeyDown={onGridKeyDown}
      >
        {weeks.map((week, wi) => (
          <div key={wi} className="grid grid-cols-7 divide-x divide-border">
            {week.map(({ dateStr, inMonth }) => {
              const dayEvents = eventsByDate.get(dateStr) ?? [];
              const isSelected = selectedDate === dateStr;
              const isToday = dateStr === today;
              const dayNum = parseInt(dateStr.slice(8), 10);

              return (
                <button
                  key={dateStr}
                  type="button"
                  data-date={dateStr}
                  tabIndex={dateStr === tabStop ? 0 : -1}
                  onClick={() => onSelectDate(isSelected ? null : dateStr)}
                  aria-pressed={isSelected}
                  aria-current={isToday ? "date" : undefined}
                  aria-label={`${formatInZone(dateStr, "date")}${dayEvents.length ? `, ${dayEvents.length} event${dayEvents.length === 1 ? "" : "s"}` : ""}`}
                  className={`min-h-[72px] p-1.5 text-left transition-colors ${
                    inMonth ? "bg-card" : "bg-surface-1/50"
                  } ${isSelected ? "ring-2 ring-inset ring-greek-500 bg-greek-50 dark:bg-greek-950/30" : "hover:bg-surface-1"}`}
                >
                  <span
                    className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium ${
                      isToday ? "bg-greek-600 text-white" : inMonth ? "text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {dayNum}
                  </span>
                  <div className="mt-0.5 space-y-0.5">
                    {dayEvents.slice(0, 2).map((e) => (
                      <div
                        key={e.id}
                        className="text-[11px] px-1 py-0.5 rounded bg-greek-100 dark:bg-greek-950/50 text-greek-800 dark:text-greek-300 truncate"
                        title={e.title}
                      >
                        {e.title}
                      </div>
                    ))}
                    {dayEvents.length > 2 && (
                      <p className="truncate text-[11px] text-muted-foreground px-1">+{dayEvents.length - 2} more</p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
