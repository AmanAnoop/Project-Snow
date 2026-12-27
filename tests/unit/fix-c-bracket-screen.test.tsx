// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  read: { data: { bracket_data: { type: "single_elimination", teams: [] } }, error: null } as object,
  saved: { data: { id: "b1" }, error: null } as object,
  updates: 0,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from() {
      let updating = false;
      const q: Record<string, unknown> = {};
      q.select = q.eq = () => q;
      q.update = () => { updating = true; state.updates += 1; return q; };
      q.single = q.maybeSingle = async () => (updating ? state.saved : state.read);
      return q;
    },
  }),
}));

import { PATCH } from "@/app/api/tournaments/brackets/route";
import { TournamentBracketManager } from "@/components/tournaments/bracket-manager";
import { advanceWinner, buildBracket, type BracketRound } from "@/lib/tournament-bracket";

const initial = { read: state.read, saved: state.saved };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); Object.assign(state, initial, { updates: 0 }); });

const patch = () => PATCH(new Request("http://t.test/api", { method: "PATCH", body: JSON.stringify({ id: "b1", rounds: [] }) }));

describe("saving a bracket", () => {
  it("succeeds when a row was saved", async () => {
    expect((await patch()).status).toBe(200);
  });

  it("stops when the bracket can't be read", async () => {
    state.read = { data: null, error: { message: "no" } };
    expect((await patch()).status).toBeGreaterThanOrEqual(400);
    expect(state.updates).toBe(0);
  });

  it("says so when there is no such bracket", async () => {
    state.read = { data: null, error: null };
    expect((await patch()).status).toBe(404);
    expect(state.updates).toBe(0);
  });

  it.each([
    ["is refused without an error", { data: null, error: null }, 403],
    ["fails", { data: null, error: { message: "no" } }, 500],
  ])("is not called a success when the write %s", async (_why, saved, status) => {
    state.saved = saved;
    expect((await patch()).status).toBe(status);
  });
});

describe("correcting a result on the screen", () => {
  function played() {
    let rounds = buildBracket("single_elimination", ["Alpha", "Bravo", "Charlie", "Delta"]);
    const win = (ri: number, id: string, team: string) => { rounds = advanceWinner(rounds, ri, id, team, 1, 0, "single_elimination"); };
    win(0, "w-r1-0", "Alpha");
    win(0, "w-r1-1", "Charlie");
    win(1, "w-r2-0", "Alpha");
    return rounds;
  }

  it("offers it on a played match, saves it and clears what followed", async () => {
    let sent: BracketRound[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") { sent = JSON.parse(String(init.body)).rounds; return Response.json({ success: true }); }
      return Response.json({ brackets: [{ id: "b1", title: "Sample Cup", status: "active", bracket_data: { type: "single_elimination", teams: ["Alpha", "Bravo", "Charlie", "Delta"], rounds: played() } }] });
    }));
    render(<TournamentBracketManager orgId="o1" />);
    fireEvent.click(await screen.findByText("Sample Cup"));
    expect(await screen.findByText("Champion: Alpha")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Bravo W" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Correct the result of Alpha v Bravo" }));
    fireEvent.click(screen.getByRole("button", { name: "Bravo W" }));
    await waitFor(() => expect(screen.queryByText("Champion: Alpha")).toBeNull());
    expect(sent[0].matches[0].winner).toBe("Bravo");
    expect(sent[1].matches[0]).toMatchObject({ team1: "Bravo", team2: "Charlie", winner: null });
  });
});
