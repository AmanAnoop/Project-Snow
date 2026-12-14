import { describe, expect, it } from "vitest";
import { csvCell, csvRow } from "@/lib/csv";
import { INJURY_SEVERITY, normalizeInjurySeverity } from "@/lib/injury-guidance";

describe("csv cells", () => {
  it("neutralises values a spreadsheet would run as a formula", () => {
    expect(csvCell('=HYPERLINK("http://evil","x")')).toBe(`"'=HYPERLINK(""http://evil"",""x"")"`);
    expect(csvCell("+1")).toBe(`"'+1"`);
    expect(csvCell("@cmd")).toBe(`"'@cmd"`);
  });

  it("quotes commas, quotes and newlines", () => {
    expect(csvRow(["a,b", 'say "hi"', "two\nlines", null])).toBe('"a,b","say ""hi""","two lines",""');
  });
});

describe("injury severity", () => {
  const allowed = ["minor", "moderate", "severe", "critical"]; // sports_injuries check constraint

  it("the form only offers values the database accepts", () => {
    for (const option of INJURY_SEVERITY) expect(allowed).toContain(option.value);
  });

  it("maps the old 'mild' value and anything unknown to minor", () => {
    expect(normalizeInjurySeverity("mild")).toBe("minor");
    expect(normalizeInjurySeverity(undefined)).toBe("minor");
    expect(normalizeInjurySeverity("Severe")).toBe("severe");
  });
});
