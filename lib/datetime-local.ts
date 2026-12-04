/**
 * <input type="datetime-local"> works in the browser's local time and has no
 * timezone. The database stores timestamps with one. Always convert at the
 * edge: local string → ISO when sending, ISO → local string when prefilling.
 */

/** "2026-10-15T19:00" in local time → "2026-10-16T00:00:00.000Z". Empty or invalid → null. */
export function localInputToIso(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** ISO timestamp → the value a datetime-local input shows for that moment in local time. */
export function isoToLocalInput(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
