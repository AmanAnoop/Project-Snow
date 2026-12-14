import { describe, expect, it } from "vitest";
import { formAudience, formSigners, isFormOverdue, responsesCsvRows } from "@/lib/form-signers";
import { csvRow } from "@/lib/csv";

const members = [
  { id: "a", full_name: "Alex", user_id: "ua", membership_status: "active" },
  { id: "b", full_name: "Ben", user_id: "ub", membership_status: "new_member" },
  { id: "c", full_name: "Cam", user_id: "uc", membership_status: "alumni" },
];

describe("formSigners", () => {
  it("chapter-wide required forms are for active and new members", () => {
    const r = formSigners({
      form: { id: "f", is_required: true },
      members,
      responses: [{ member_id: "b", submitted_at: "2026-03-01T00:00:00Z" }],
    });
    expect(r.audience).toBe("chapter");
    expect(r.signed.map((s) => s.memberId)).toEqual(["b"]);
    expect(r.notSigned.map((s) => s.memberId)).toEqual(["a"]);
    expect(r.notSigned[0].userId).toBe("ua");
  });

  it("event forms are for members going to the event", () => {
    const r = formSigners({
      form: { id: "f", is_required: false, event_id: "e" },
      members,
      responses: [{ member_id: "a" }],
      goingMemberIds: ["a", "c", "c"],
    });
    expect(r.audience).toBe("event");
    expect(r.signed.map((s) => s.memberId)).toEqual(["a"]);
    expect(r.notSigned.map((s) => s.memberId)).toEqual(["c"]);
  });

  it("other forms have nobody left to sign", () => {
    const r = formSigners({ form: { id: "f" }, members, responses: [{ member_id: "a" }] });
    expect(formAudience({ id: "f" })).toBe("none");
    expect(r.notSigned).toEqual([]);
    expect(r.signed).toHaveLength(1);
  });
});

describe("isFormOverdue", () => {
  it("compares the due date with today in the chapter time zone", () => {
    const now = new Date("2026-03-11T03:00:00Z"); // Mar 10, 10pm in Chicago
    expect(isFormOverdue({ due_date: "2026-03-10" }, "America/Chicago", now)).toBe(false);
    expect(isFormOverdue({ due_date: "2026-03-10" }, "UTC", now)).toBe(true);
    expect(isFormOverdue({ due_date: "2026-03-09" }, "America/Chicago", now)).toBe(true);
    expect(isFormOverdue({ due_date: null }, "America/Chicago", now)).toBe(false);
  });
});

describe("responsesCsvRows", () => {
  it("builds a header and one row per response; cells are formula-safe", () => {
    const rows = responsesCsvRows({
      fields: [
        { id: "1", label: "Agree", type: "checkbox" },
        { id: "2", label: "Phone", type: "text" },
        { id: "3", label: "Signature", type: "signature" },
      ],
      responses: [{ responses: { 1: true, 2: "=HYPERLINK()", 3: "data:image/png" }, member_name: "Alex", submitted_at: "2026-03-01" }],
    });
    expect(rows[0]).toEqual(["Member", "Email", "Submitted at", "Agree", "Phone", "Signed"]);
    expect(rows[1]).toEqual(["Alex", "", "2026-03-01", "yes", "=HYPERLINK()", "yes"]);
    expect(csvRow(rows[1])).toContain(`"'=HYPERLINK()"`);
  });
});
