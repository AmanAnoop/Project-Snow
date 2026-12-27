// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const org = { orgId: "o1", userId: "u1", orgType: "club", orgTimeZone: "America/Chicago", loading: false };
vi.mock("@/hooks/use-org", () => ({ useOrg: () => org }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ ...org, can: () => true }) }));
vi.mock("react-hot-toast", () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
import StandingsPage from "@/app/(app)/standings/page";
import { computeStandings } from "@/lib/sports-standings";
import { ConfirmProvider } from "@/components/ui";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : /\.tsx?$/.test(f.name) ? [join(dir, f.name)] : []));

it("no screen uses the browser's own yes or no box", () => {
  const found = [...files("app"), ...files("components"), ...files("hooks")].flatMap((file) => {
    const code = readFileSync(file, "utf8");
    // The app's dialog is asked with a title and waited for. The browser's takes a sentence.
    return /window\.confirm\(/.test(code) || [...code.matchAll(/(?<![\w.])confirm\((?!\s*\{|\s*\)|question\))/g)].length ? [file] : [];
  });
  expect(found).toEqual([]);
});

it("removing something asks in the app's dialog, and Cancel changes nothing", async () => {
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (init?.method) sent.push(`${init.method} ${url}`);
    return Response.json({ standings: computeStandings([{ id: "g1", opponent: "State", played_at: "2027-01-02", score_us: 3, score_them: 1, result: "win", location: null }]) });
  });
  render(<ConfirmProvider><StandingsPage /></ConfirmProvider>);
  const remove = await screen.findByRole("button", { name: "Remove" });
  await act(async () => { fireEvent.click(remove); });
  expect(await screen.findByRole("alertdialog")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Cancel" })); });
  expect(sent).toEqual([]);
  await act(async () => { fireEvent.click(remove); });
  await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Remove result" })); });
  expect(sent).toEqual(["DELETE /api/sports/standings?id=g1"]);
});
