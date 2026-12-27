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
function database(answers: { update?: object; leave?: object; files?: string[] }) {
  const removed: string[][] = [];
  const written: object[] = [];
  const q: Record<string, unknown> = {};
  q.update = (row: object) => { written.push(row); return q; };
  q.eq = q.select = () => q;
  q.maybeSingle = async () => answers.update ?? { data: { user_id: "u1" }, error: null };
  const client = {
    from: () => q,
    rpc: async () => answers.leave ?? { data: false, error: null },
    storage: { from: () => ({
      list: async () => ({ data: (answers.files ?? ["a.jpg"]).map((name) => ({ name })), error: null }),
      remove: async (paths: string[]) => { removed.push(paths); return { error: null }; },
    }) },
  };
  return { client: client as never, removed, written };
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

  it("says so when pausing or resuming did not save", async () => {
    for (const update of [{ data: null, error: { message: "no" } }, { data: null, error: null }]) {
      expect(await setPaused(database({ update }).client, "u1", true)).toMatch(/couldn't/i);
    }
    const db = database({});
    expect(await setPaused(db.client, "u1", false)).toBeNull();
    expect(db.written).toEqual([{ paused: false, is_active: true }]);
  });

  it("removes the photo files on delete", async () => {
    const db = database({});
    expect(await deleteProfile(db.client, "u1")).toBeNull();
    expect(db.removed).toEqual([["greekmatch/u1/a.jpg"]]);
  });

  it("keeps them while a report is open, and touches nothing when delete fails", async () => {
    const kept = database({ leave: { data: true, error: null } });
    expect(await deleteProfile(kept.client, "u1")).toBeNull();
    const failed = database({ leave: { data: null, error: { message: "no" } } });
    expect(await deleteProfile(failed.client, "u1")).toMatch(/couldn't/i);
    expect([...kept.removed, ...failed.removed]).toEqual([]);
  });
});
