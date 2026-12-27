// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Document } from "@/types";

const state = vi.hoisted(() => ({ removed: [] as string[], tables: [] as string[], fail: false }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => {
      state.tables.push(table);
      const query = {
        select: () => query, eq: () => query,
        order: async () => (state.fail ? { data: null, error: { message: "x" } } : { data: [{ id: "v1", version: 1, created_at: "2026-10-01T12:00:00Z" }], error: null }),
      };
      return query;
    },
    storage: { from: () => ({ upload: async (path: string) => ({ data: { path }, error: null }), remove: async (paths: string[]) => { state.removed.push(...paths); } }) },
  }),
}));
import { DocumentTable } from "@/components/documents/document-table";
import { DocumentVersionHistory } from "@/components/documents/document-version-history";

const doc = { id: "d1", org_id: "o1", title: "Bylaws", storage_path: "o1/v2.pdf", url: null, version: 2, created_at: "2026-10-01T12:00:00Z", file_size_bytes: 10 } as unknown as Document;
const show = (canManage: boolean) => render(<DocumentVersionHistory doc={doc} orgId="o1" canManage={canManage} open onClose={vi.fn()} onUpdated={vi.fn()} />);
const answer = (body: object, status = 200) => { const f = vi.fn(async (..._args: unknown[]) => Response.json(body, { status })); vi.stubGlobal("fetch", f); return f; };

beforeEach(() => { Object.assign(state, { removed: [], tables: [], fail: false }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("a document's history", () => {
  it("opens an older version through a fresh link", async () => {
    const fetched = answer({ url: "https://files.test/v1" });
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    show(false);
    fireEvent.click(await screen.findByRole("button", { name: "Download version 1" }));
    await waitFor(() => expect(opened).toHaveBeenCalledWith("https://files.test/v1", "_blank", "noopener"));
    expect(fetched.mock.calls[0][0]).toBe("/api/documents/signed-url?org_id=o1&document_id=d1&version_id=v1");
  });

  it("says when the older versions didn't load", async () => {
    state.fail = true;
    show(false);
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't load the older versions.");
    expect(screen.queryByText("No older versions.")).toBeNull();
  });

  it("offers a new version only to people who manage documents", async () => {
    show(false);
    await screen.findByText(/^v1/);
    expect(screen.queryByRole("button", { name: /Upload new version/ })).toBeNull();
    cleanup();
    show(true);
    expect(await screen.findByRole("button", { name: /Upload new version/ })).toBeTruthy();
  });

  it("saves a new version in one step, and takes the file back when it isn't saved", async () => {
    const fetched = answer({ error: "Someone else saved a newer version." }, 409);
    show(true);
    fireEvent.change(await screen.findByLabelText("New version file"), { target: { files: [new File(["x"], "new.pdf", { type: "application/pdf" })] } });
    await waitFor(() => expect(state.removed).toHaveLength(1));
    const [address, init] = fetched.mock.calls[0] as [string, { body: string }];
    expect(address).toBe("/api/documents/d1/version");
    expect(JSON.parse(init.body)).toMatchObject({ orgId: "o1", expectedVersion: 2, storagePath: state.removed[0] });
    // Nothing is written to the database from the page itself.
    expect(new Set(state.tables)).toEqual(new Set(["document_versions"]));
  });
});

it("the documents list opens the history of a stored file, not of an outside link", () => {
  const onVersions = vi.fn();
  render(<DocumentTable docs={[doc, { ...doc, id: "d2", title: "Handbook", url: "https://national.test" }]} onDownload={vi.fn()} onVersions={onVersions} />);
  fireEvent.click(screen.getByRole("button", { name: "Versions of Bylaws" }));
  expect(onVersions).toHaveBeenCalledWith(doc);
  expect(screen.queryByRole("button", { name: "Versions of Handbook" })).toBeNull();
});
