/**
 * One CSV cell. Quotes the value, and puts an apostrophe in front of
 * anything a spreadsheet would run as a formula (=, +, -, @, tab, CR).
 */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
}

export function csvRow(values: unknown[]): string {
  return values.map(csvCell).join(",");
}
