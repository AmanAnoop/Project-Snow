// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GreekMatchSettings, type GreekMatchFormData } from "@/components/profile/greekmatch-settings";
import { deleteProfile, setPaused } from "@/components/profile/greekmatch-actions";

const form: GreekMatchFormData = {
  optedIn: true, paused: false, displayName: "Sample", birthDate: "", birthDateSaved: true, gender: "man",
  interestedIn: ["women"], showOrgName: true, showFullName: false, sameOrgOk: false, minAge: "18", maxAge: "30",
  bio: "", major: "", graduationYear: "", interests: "",
};
const noop = () => {};
const show = (paused: boolean) => {
  const calls = { pause: vi.fn(), resume: vi.fn(), remove: vi.fn() };
  render(<GreekMatchSettings form={{ ...form, paused }} onChange={noop} onToggleInterest={noop} onSave={noop}
    onPause={calls.pause} onResume={calls.resume} onDelete={calls.remove} />);
  return calls;
};
afterEach(cleanup);

/** A database whose answers are chosen by the test. */
function database(answers: { update?: object; resume?: object }) {
  const written: object[] = [];
  const called: string[] = [];
  const q: Record<string, unknown> = {};
  q.update = (row: object) => { written.push(row); return q; };
  q.eq = q.select = () => q;
  q.maybeSingle = async () => answers.update ?? { data: { user_id: "u1" }, error: null };
  const client = {
    from: () => q,
    rpc: async (name: string) => { called.push(name); return answers.resume ?? { data: null, error: null }; },
  };
  return { client: client as never, written, called };
}

describe("pause, resume and delete", () => {
  it("offers Pause while active and Resume while paused", () => {
    show(false);
    expect(screen.getByRole("button", { name: "Pause" })).toBeTruthy();
    cleanup();
    const calls = show(true);
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(calls.resume).toHaveBeenCalled();
  });

  it("asks before deleting and says what goes", () => {
    const calls = show(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete profile" }));
    expect(screen.getByText(/photos, profile and messages/i)).toBeTruthy();
    expect(calls.remove).not.toHaveBeenCalled();
  });

  it("says so when pausing did not save", async () => {
    for (const update of [{ data: null, error: { message: "no" } }, { data: null, error: null }]) {
      expect(await setPaused(database({ update }).client, "u1", true)).toMatch(/couldn't/i);
    }
  });

  it("resumes only through the database step that checks eligibility", async () => {
    const db = database({});
    expect(await setPaused(db.client, "u1", false)).toBeNull();
    expect([db.called, db.written]).toEqual([["greekmatch_resume"], []]);
    const refused = database({ resume: { data: null, error: { code: "42501" } } });
    expect(await setPaused(refused.client, "u1", false)).toMatch(/can't resume/i);
    const failed = database({ resume: { data: null, error: { code: "XX000" } } });
    expect(await setPaused(failed.client, "u1", false)).toMatch(/couldn't resume/i);
  });

  it("asks the server to delete, and says so when that fails", async () => {
    const fetch = vi.fn(async () => Response.json({ deleted: true }));
    vi.stubGlobal("fetch", fetch);
    expect(await deleteProfile()).toBeNull();
    expect(fetch).toHaveBeenCalledWith("/api/greekmatch/profiles", { method: "DELETE" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 502 })));
    expect(await deleteProfile()).toMatch(/couldn't/i);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await deleteProfile()).toMatch(/couldn't/i);
    vi.unstubAllGlobals();
  });
});
