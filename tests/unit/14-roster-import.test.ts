import { describe, expect, it } from "vitest";
import {
  cleanEmail,
  cleanText,
  normalizeImportRows,
  summarizePlan,
} from "@/components/roster/roster-import-plan";

/** 148 rows the way a chapter's spreadsheet really looks. */
function chapterSheet() {
  const rows: Array<Record<string, unknown>> = [];
  for (let i = 1; i <= 140; i++) {
    rows.push({ "\uFEFFFirst Name": `First${i}`, "Last Name": `Last${i}`, "E-mail Address": ` Person${i}@TAMU.edu `, "Phone Number": "(979) 555-0100", Role: "president", Status: "officer", "Grad Year": "2027" });
  }
  rows.push({ "First Name": "Dup", "Last Name": "One", "E-mail Address": "person1@tamu.edu" });
  rows.push({ "First Name": "No", "Last Name": "Email", "E-mail Address": "" });
  rows.push({ "First Name": "Zoë", "Last Name": "Ångström\u200B", "E-mail Address": "mailto:zoe@tamu.edu" });
  rows.push({ "First Name": "Tab\tIn", "Last Name": "Name\n", "E-mail Address": "<tab@tamu.edu>" });
  rows.push({ Name: "Full Name Column", Email: "full@tamu.edu" });
  rows.push({ "First Name": "", "Last Name": "", "E-mail Address": "" }); // blank line from the sheet
  rows.push({ "First Name": "=HYPERLINK(\"x\")", "Last Name": "Formula", "E-mail Address": "formula@tamu.edu" });
  rows.push({ "First Name": "Last", "Last Name": "Row", "E-mail Address": "last@tamu.edu" });
  return rows;
}

describe("normalizeImportRows", () => {
  it("reads 148 real-looking rows and drops only the empty one", () => {
    const rows = normalizeImportRows(chapterSheet());
    expect(chapterSheet()).toHaveLength(148);
    expect(rows).toHaveLength(147);
  });

  it("never passes a role or status through", () => {
    for (const row of normalizeImportRows(chapterSheet())) {
      expect(Object.keys(row).sort()).toEqual(
        ["class_year", "email", "full_name", "graduation_year", "hometown", "major", "phone"],
      );
    }
  });

  it("joins first and last names and cleans emails", () => {
    const [first] = normalizeImportRows(chapterSheet());
    expect(first).toMatchObject({ full_name: "First1 Last1", email: "person1@tamu.edu", graduation_year: "2027" });
  });

  it("keeps accents and removes hidden characters", () => {
    const rows = normalizeImportRows(chapterSheet());
    expect(rows.find((r) => r.email === "zoe@tamu.edu")?.full_name).toBe("Zoë Ångström");
    expect(rows.find((r) => r.email === "tab@tamu.edu")?.full_name).toBe("Tab In Name");
  });

  it("keeps a missing email empty so the database skips that row instead of making one up", () => {
    const rows = normalizeImportRows(chapterSheet());
    expect(rows.find((r) => r.full_name === "No Email")?.email).toBe("");
    expect(rows.some((r) => r.email.includes("import.local"))).toBe(false);
  });

  it("reads a single name column too", () => {
    const rows = normalizeImportRows(chapterSheet());
    expect(rows.find((r) => r.email === "full@tamu.edu")?.full_name).toBe("Full Name Column");
  });
});

describe("cleaning helpers", () => {
  it("cleanText bounds length and spacing", () => {
    expect(cleanText("  a \u0000 b  ", 10)).toBe("a b");
    expect(cleanText("x".repeat(500), 200)).toHaveLength(200);
    expect(cleanText(null)).toBe("");
  });
  it("cleanEmail lowercases and strips wrappers", () => {
    expect(cleanEmail(" <Mailto:A.B@X.EDU> ")).toBe("a.b@x.edu");
  });
});

describe("summarizePlan", () => {
  it("says what will happen in plain words", () => {
    expect(summarizePlan({ committed: false, counts: { add: 141, skip_missing_email: 2, skip_duplicate_in_file: 3 } }))
      .toBe("Will add 141 people as general members. 5 people skipped.");
    expect(summarizePlan({ committed: true, counts: { add: 1 } })).toBe("Added 1 person as general members.");
  });
});
