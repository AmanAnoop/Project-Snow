"use client";

import { useEffect, useState } from "react";

type Style = "day-time" | "day" | "time";

function format(iso: string, style: Style, timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const day = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  if (style === "day") return day;
  if (style === "time") return time;
  return `${day} · ${time}`;
}

/**
 * A date shown in the reader's own time zone. The server does not know the
 * zone, so the first paint is replaced with the local value in the browser.
 */
export function LocalTime({ iso, style = "day-time", className }: { iso: string; style?: Style; className?: string }) {
  const [text, setText] = useState(() => format(iso, style, "UTC"));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setText(format(iso, style));
    setReady(true);
  }, [iso, style]);
  return (
    <time dateTime={iso} className={className} style={ready ? undefined : { visibility: "hidden" }}>
      {text}
    </time>
  );
}
