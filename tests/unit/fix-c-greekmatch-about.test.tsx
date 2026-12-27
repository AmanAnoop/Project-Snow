// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GreekMatchSettings, type GreekMatchFormData } from "@/components/profile/greekmatch-settings";
import { aboutFields, aboutValues } from "@/components/profile/greekmatch-about";
import { scoreGreekMatch, type GreekMatchProfile } from "@/lib/greekmatch-scorer";

const person = (patch: Partial<GreekMatchProfile> = {}): GreekMatchProfile =>
  ({ user_id: "u", interests: [], major: null, graduation_year: null, ...patch });

afterEach(cleanup);

describe("a match score", () => {
  it.each([
    ["nothing is filled in", person(), person()],
    ["only one thing can be compared", person({ major: "Biology" }), person({ major: "Biology" })],
    ["they filled in different things", person({ major: "Biology", interests: ["golf"] }), person({ graduation_year: 2028 })],
  ])("is not shown when %s", (_why, a, b) => {
    expect(scoreGreekMatch(a, b).score).toBeNull();
  });

  it("is real once two things can be compared", () => {
    const a = person({ major: "Biology", graduation_year: 2028 });
    expect(scoreGreekMatch(a, { ...a }).score).toBe(35);
  });
});

describe("GreekMatch setup", () => {
  it.each([false, true])("asks for bio, major, graduation year and interests (joined: %s)", (optedIn) => {
    const form: GreekMatchFormData = {
      optedIn, paused: false, displayName: "Sample", birthDate: "", birthDateSaved: true, gender: "man", interestedIn: ["women"],
      showOrgName: true, showFullName: false, sameOrgOk: false, minAge: "18", maxAge: "30",
      bio: "", major: "", graduationYear: "", interests: "",
    };
    const onChange = vi.fn();
    const noop = () => {};
    render(<GreekMatchSettings form={form} onChange={onChange} onToggleInterest={noop} onSave={noop} onPause={noop} onResume={noop} onDelete={noop} />);
    for (const label of [/about you/i, /major/i, /graduation year/i, /your interests/i]) expect(screen.getByLabelText(label)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/major/i), { target: { value: "Biology" } });
    expect(onChange).toHaveBeenCalledWith({ major: "Biology" });
  });

  it("saves what was typed, tidied, and reads it back", () => {
    const saved = aboutValues({ bio: "  Hello ", major: "Biology", graduationYear: "2028", interests: "Golf, chess,, golf , " });
    expect(saved).toEqual({ bio: "Hello", major: "Biology", graduation_year: 2028, interests: ["Golf", "chess"] });
    expect(aboutFields(saved)).toEqual({ bio: "Hello", major: "Biology", graduationYear: "2028", interests: "Golf, chess" });
  });

  it("saves empty boxes as nothing", () => {
    expect(aboutValues({ bio: " ", major: "", graduationYear: "soon", interests: "" }))
      .toEqual({ bio: null, major: null, graduation_year: null, interests: [] });
  });
});
