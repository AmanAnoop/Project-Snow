// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Document } from "@/types";

const state = vi.hoisted(() => ({ removed: [] as string[], uploaded: [] as string[], tables: [] as string[], fail: false, current: null as string | null, history: [] as string[], unreadable: false }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => {
      state.tables.push(table);
      const query = {
        select: () => query, eq: () => query,
        maybeSingle: async () => (state.unreadable ? { data: null, error: { message: "x" } } : { data: { storage_path: state.current }, error: null }),
        // Awaited directly: which files the history holds.
        then: (done: (r: unknown) => unknown) => Promise.resolve(state.unreadable ? { data: null, error: { message: "x" } } : { data: state.history.map((storage_path) => ({ storage_path })), error: null }).then(done),
        order: async () => (state.fail ? { data: null, error: { message: "x" } } : { data: [{ id: "v1", version: 1, created_at: "2026-10-01T12:00:00Z" }], error: null }),
      };
      return query;
    },
    storage: { from: () => ({ upload: async (path: string) => { state.uploaded.push(path); return { data: { path }, error: null }; }, remove: async (paths: string[]) => { state.removed.push(...paths); } }) },
  }),
}));
import { DocumentTable } from "@/components/documents/document-table";
import { DocumentVersionHistory } from "@/components/documents/document-version-history";

const doc = { id: "d1", org_id: "o1", title: "Bylaws", storage_path: "o1/v2.pdf", url: null, version: 2, created_at: "2026-10-01T12:00:00Z", file_size_bytes: 10 } as unknown as Document;
const show = (canManage: boolean) => render(<DocumentVersionHistory doc={doc} orgId="o1" canManage={canManage} open onClose={vi.fn()} onUpdated={vi.fn()} />);
const answer = (body: object, status = 200) => { const f = vi.fn(async (..._args: unknown[]) => Response.json(body, { status })); vi.stubGlobal("fetch", f); return f; };

beforeEach(() => { Object.assign(state, { removed: [], uploaded: [], tables: [], fail: false, current: "o1/v2.pdf", history: [], unreadable: false }); });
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
    // Refused for certain, so it is asked once. Nothing is written to the database from the page itself.
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(new Set(state.tables)).toEqual(new Set(["document_versions"]));
  });
});

describe("when the answer to a save is lost", () => {
  const upload = async () => {
    const onUpdated = vi.fn();
    render(<DocumentVersionHistory doc={doc} orgId="o1" canManage open onClose={vi.fn()} onUpdated={onUpdated} />);
    fireEvent.change(await screen.findByLabelText("New version file"), { target: { files: [new File(["x"], "new.pdf", { type: "application/pdf" })] } });
    await waitFor(() => expect(state.uploaded).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("button", { name: /Upload new version/ })).toBeTruthy());
    return { onUpdated, path: state.uploaded[0] };
  };
  /** Each answer in turn, then the last one again. Null is a lost connection. */
  const answers = (...list: Array<[number, object] | null>) => {
    const f = vi.fn(async (..._args: unknown[]) => {
      const next = list.length > 1 ? list.shift()! : list[0];
      if (!next) throw new TypeError("Failed to fetch");
      return Response.json(next[1], { status: next[0] });
    });
    vi.stubGlobal("fetch", f);
    return f;
  };

  it.each([["the connection drops", null], ["the server answers with an error", [502, {}] as [number, object]]])("a version that was saved keeps its file when %s", async (_what, first) => {
    // The database answers the same save sent again with the saved document.
    const fetched = answers(first, [200, { version: 3 }]);
    const { onUpdated } = await upload();
    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
    expect(fetched.mock.calls[1]).toEqual(fetched.mock.calls[0]);
    expect(state.removed).toEqual([]);
  });

  it("keeps the file when it was saved and someone has saved another since", async () => {
    answers(null, [409, { error: "Someone else saved a newer version." }]);
    const uploaded = state.uploaded;
    Object.defineProperty(state, "history", { configurable: true, enumerable: true, get: () => uploaded, set: () => {} });
    const { onUpdated } = await upload();
    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
    expect(state.removed).toEqual([]);
    Object.defineProperty(state, "history", { configurable: true, enumerable: true, writable: true, value: [] });
  });

  it("takes the file back only once the server is sure it wasn't saved", async () => {
    answers(null, [409, { error: "Someone else saved a newer version." }]);
    const { onUpdated, path } = await upload();
    await waitFor(() => expect(state.removed).toEqual([path]));
    expect(onUpdated).not.toHaveBeenCalled();
  });

  it.each([["the server stays away", null, false], ["the document can't be read", [409, {}] as [number, object], true]])("keeps the file when %s", async (_what, second, unreadable) => {
    const fetched = answers(null, second);
    state.unreadable = unreadable;
    const { onUpdated } = await upload();
    await waitFor(() => expect(fetched).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("We can't tell yet whether version 3 was saved."));
    expect(state.removed).toEqual([]);
    expect(onUpdated).not.toHaveBeenCalled();
  });
});

it("the documents list opens the history of a stored file, not of an outside link", () => {
  const onVersions = vi.fn();
  render(<DocumentTable docs={[doc, { ...doc, id: "d2", title: "Handbook", url: "https://national.test" }]} onDownload={vi.fn()} onVersions={onVersions} />);
  fireEvent.click(screen.getByRole("button", { name: "Versions of Bylaws" }));
  expect(onVersions).toHaveBeenCalledWith(doc);
  expect(screen.queryByRole("button", { name: "Versions of Handbook" })).toBeNull();
});
