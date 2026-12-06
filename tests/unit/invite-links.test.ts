import { describe, expect, it } from "vitest";
import { escapeHtml, memberJoinPath, memberJoinUrl, normalizeInviteCode } from "@/lib/invite-links";

describe("member join links", () => {
  it("normalizes codes to upper-case letters and digits", () => {
    expect(normalizeInviteCode(" 4bdfaa37 ")).toBe("4BDFAA37");
    expect(normalizeInviteCode("ab-cd/../x")).toBe("ABCDX");
    expect(normalizeInviteCode(undefined)).toBe("");
    expect(normalizeInviteCode(["A"])).toBe("");
  });

  it("opens onboarding with the code, never the recruitment page", () => {
    expect(memberJoinPath("4bdfaa37")).toBe("/onboarding?code=4BDFAA37");
    expect(memberJoinPath("")).toBe("/onboarding");
    expect(memberJoinUrl("https://touse-os.vercel.app/", "4BDFAA37")).toBe(
      "https://touse-os.vercel.app/onboarding?code=4BDFAA37",
    );
    expect(memberJoinUrl("https://x.test", "A&next=//evil.test")).toBe("https://x.test/onboarding?code=ANEXTEVILTEST");
  });

  it("escapes organization names used in invite emails", () => {
    expect(escapeHtml(`<b onclick="x">A&B's</b>`)).toBe("&lt;b onclick=&quot;x&quot;&gt;A&amp;B&#39;s&lt;/b&gt;");
  });
});
