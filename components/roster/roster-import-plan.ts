/**
 * Turns rows from a roster spreadsheet into the shape the import_roster
 * database step expects (migration 212). Only names, contact and school
 * details are read: role and status columns are ignored, because everyone is
 * imported as a general member.
 */

export interface ImportRow {
  full_name: string;
  email: string;
  phone: string;
  class_year: string;
  major: string;
  hometown: string;
  graduation_year: string;
}

export type ImportOutcome =
  | "add"
  | "restore"
  | "skip_missing_email"
  | "skip_missing_name"
  | "skip_duplicate_in_file"
  | "skip_on_roster"
  | "skip_removed";

export interface ImportPlanRow {
  index: number;
  full_name: string;
  email: string;
  outcome: ImportOutcome;
  reason: string | null;
}

export interface ImportPlan {
  batch_id: string | null;
  committed: boolean;
  counts: Partial<Record<ImportOutcome, number>>;
  rows: ImportPlanRow[];
}

export const MAX_IMPORT_ROWS = 2000;

/** Header spellings people actually use, compared without case, spaces or punctuation. */
const HEADERS: Record<keyof ImportRow | "first_name" | "last_name", string[]> = {
  full_name: ["name", "fullname", "membername", "full name"],
  first_name: ["firstname", "first", "givenname"],
  last_name: ["lastname", "last", "surname", "familyname"],
  email: ["email", "emailaddress", "e-mail", "schoolemail", "tamuemail", "mail"],
  phone: ["phone", "phonenumber", "mobile", "cell", "cellphone"],
  class_year: ["classyear", "class", "year", "pledgeclass"],
  major: ["major", "fieldofstudy"],
  hometown: ["hometown", "city", "from"],
  graduation_year: ["graduationyear", "gradyear", "expectedgraduation"],
};

function headerKey(raw: string): string {
  return raw.normalize("NFKC").replace(/^\uFEFF/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Plain, single-line text: no hidden characters, normal spacing. */
export function cleanText(value: unknown, max = 200): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .normalize("NFC")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function cleanEmail(value: unknown): string {
  return cleanText(value, 254)
    .replace(/\s+/g, "")
    .replace(/^<|>$/g, "")
    .replace(/^mailto:/i, "")
    .toLowerCase();
}

export function normalizeImportRows(rows: Array<Record<string, unknown>>): ImportRow[] {
  return rows.map((raw) => {
    const byKey = new Map<string, unknown>();
    for (const [k, v] of Object.entries(raw ?? {})) byKey.set(headerKey(k), v);
    const pick = (field: keyof typeof HEADERS) => {
      for (const alias of HEADERS[field]) {
        const v = byKey.get(headerKey(alias));
        if (v !== undefined && cleanText(v) !== "") return v;
      }
      return "";
    };
    const first = cleanText(pick("first_name"), 100);
    const last = cleanText(pick("last_name"), 100);
    const full = cleanText(pick("full_name")) || [first, last].filter(Boolean).join(" ");
    return {
      full_name: full,
      email: cleanEmail(pick("email")),
      phone: cleanText(pick("phone"), 40),
      class_year: cleanText(pick("class_year"), 40),
      major: cleanText(pick("major"), 120),
      hometown: cleanText(pick("hometown"), 120),
      graduation_year: cleanText(pick("graduation_year"), 4),
    };
  }).filter((r) => Object.values(r).some((v) => v !== ""));
}

const REASONS: Record<ImportOutcome, string> = {
  add: "Will be added",
  restore: "Will be added back",
  skip_missing_email: "Needs an email address",
  skip_missing_name: "Needs a name",
  skip_duplicate_in_file: "Listed more than once in this file",
  skip_on_roster: "Already on the roster",
  skip_removed: "Was removed from the chapter",
};

export function outcomeLabel(outcome: ImportOutcome): string {
  return REASONS[outcome] ?? outcome;
}

/** One sentence for the preview and the success message. */
export function summarizePlan(plan: Pick<ImportPlan, "counts" | "committed">): string {
  const c = plan.counts;
  const adding = (c.add ?? 0) + (c.restore ?? 0);
  const skipped = Object.entries(c)
    .filter(([k]) => k.startsWith("skip_"))
    .reduce((s, [, n]) => s + (n ?? 0), 0);
  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
  const verb = plan.committed ? "Added" : "Will add";
  return skipped > 0
    ? `${verb} ${people(adding)} as general members. ${people(skipped)} skipped.`
    : `${verb} ${people(adding)} as general members.`;
}
