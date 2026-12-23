import { describe, expect, it } from "vitest";
import {
  applyProfileVisibility,
  MEMBER_PRIVATE_COLUMNS,
  MEMBER_PUBLIC_COLUMNS,
  mergePrivateDetails,
} from "@/lib/member-filters";

const base = { full_name: "A", email: "a@x.edu", bio: "hi", major: "Bio", interests: ["rugby"], role: "general_member" };

describe("MEMBER_PUBLIC_COLUMNS", () => {
  it("leaves out every private column", () => {
    const cols = MEMBER_PUBLIC_COLUMNS.split(", ");
    for (const c of MEMBER_PRIVATE_COLUMNS) expect(cols).not.toContain(c);
    expect(cols).toContain("profile_visibility");
  });
});

describe("applyProfileVisibility", () => {
  const rows = [
    { id: "1", user_id: "u1", profile_visibility: "org_members", ...base },
    { id: "2", user_id: "u2", profile_visibility: "officers_only", ...base },
    { id: "3", user_id: "u3", profile_visibility: "private", ...base },
  ];

  it("hides about fields from other members", () => {
    const seen = applyProfileVisibility(rows, { userId: "u9", isOfficer: false });
    expect(seen[0].bio).toBe("hi");
    expect(seen[1].bio).toBeNull();
    expect(seen[1].interests).toEqual([]);
    expect(seen[2].email).toBeNull();
    expect(seen[2].full_name).toBe("A");
    expect(seen[2].role).toBe("general_member");
  });

  it("shows everything to officers and to the member themselves", () => {
    expect(applyProfileVisibility(rows, { userId: "u9", isOfficer: true })[2].bio).toBe("hi");
    expect(applyProfileVisibility(rows, { userId: "u3", isOfficer: false })[2].bio).toBe("hi");
  });
});

describe("mergePrivateDetails", () => {
  it("adds only the rows the database returned", () => {
    const merged = mergePrivateDetails(
      [{ id: "1" }, { id: "2" }],
      [{ member_id: "2", phone: "555", birthday: null, emergency_contact_name: "Mom", emergency_contact_phone: null, emergency_contact_relation: null, notes: null }],
    );
    expect(merged[0]).toEqual({ id: "1" });
    expect(merged[1]).toMatchObject({ id: "2", phone: "555", emergency_contact_name: "Mom" });
    expect("member_id" in merged[1]).toBe(false);
  });
});
