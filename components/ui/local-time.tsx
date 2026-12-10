"use client";

import { useEffect, useState } from "react";
import { useActiveOrgContext } from "@/components/providers/active-org-provider";
import { formatInZone } from "@/lib/datetime";

type Style = "day-time" | "day" | "time";

function format(iso: string, style: Style, timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const opts = timeZone ? { timeZone } : {};
  const day = /^\d{4}-\d{2}-\d{2}$/.test(iso)
    ? formatInZone(iso, "dateShort")
    : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...opts });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...opts });
  if (style === "day") return day;
  if (style === "time") return time;
  return `${day} · ${time}`;
}

/**
 * A date shown in the chapter's time zone (organizations.timezone), the same
 * zone every other page and every notification uses. Outside a chapter (the
 * public event page) it falls back to the reader's own zone.
 */
export function LocalTime({
  iso,
  style = "day-time",
  className,
  timeZone,
}: {
  iso: string;
  style?: Style;
  className?: string;
  timeZone?: string;
}) {
  const org = useActiveOrgContext();
  const zone = timeZone ?? org?.orgTimeZone;
  const [text, setText] = useState(() => format(iso, style, zone ?? "UTC"));
  const [ready, setReady] = useState(Boolean(zone));
  useEffect(() => {
    setText(format(iso, style, zone));
    setReady(true);
  }, [iso, style, zone]);
  return (
    <time dateTime={iso} className={className} style={ready ? undefined : { visibility: "hidden" }}>
      {text}
    </time>
  );
}
