import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ORG, request, signInAs } from "./02-route-access";

// The database decides what is queued and what is still used (migration 327 has its own test).
// Here: the queued files really leave storage, and a failure keeps them on the list.
let db: FakeDb;
const state = vi.hoisted(() => ({ queue: [] as Array<{ id: number; bucket: string; path: string; tried?: boolean }>, stored: new Set<string>(), broken: false, noQueue: false }));
const files = {
  rpc: async (fn: string, args: { p_limit?: number; p_id?: number; p_error?: string | null }) => {
    if (fn === "claim_removed_files") {
      if (state.noQueue) return { data: null, error: { message: "db failure" } };
      const batch = state.queue.filter((f) => !f.tried).slice(0, args.p_limit);
      batch.forEach((f) => { f.tried = true; });
      return { data: batch, error: null };
    }
    if (args.p_error === null) state.queue = state.queue.filter((f) => f.id !== args.p_id);
    return { data: null, error: null };
  },
  storage: {
    from: (bucket: string) => ({
      remove: async (paths: string[]) => {
        if (state.broken) return { data: null, error: { message: "storage is down" } };
        paths.forEach((p) => state.stored.delete(`${bucket}/${p}`));
        return { data: [], error: null };
      },
    }),
  },
};
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeClient(db, "user"),
  createServiceClient: async () => ({ ...fakeClient(db, "service"), ...files }),
}));
vi.mock("@/lib/activity", () => ({ logActivity: async () => {} }));
vi.mock("@/lib/cron-auth", () => ({ cronJob: (_name: string, run: (s: unknown) => Promise<object>) => () => run(files) }));
import { DELETE as removeDocument } from "@/app/api/documents/route";
import { DELETE as removeAsset } from "@/app/api/social-assets/route";
import { DELETE as removeTask, PATCH as changeTask } from "@/app/api/tasks/route";
import { GET as cleanUp } from "@/app/api/cron/clean-up-files/route";

const ID = "22222222-2222-4222-8222-222222222222";
const job = cleanUp as unknown as () => Promise<{ removed: number }>;
const queue = (...paths: string[]) => paths.forEach((path) => { state.queue.push({ id: state.queue.length + 1, bucket: "documents", path }); state.stored.add(`documents/${path}`); });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(state, { queue: [], stored: new Set(), broken: false, noQueue: false });
  db = createFakeDb();
  db.tables = {
    documents: [{ id: ID, org_id: ORG, storage_path: `${ORG}/a.pdf` }],
    social_assets: [{ id: ID, org_id: ORG, file_url: `${ORG}/a.pdf` }],
    tasks: [{ id: ID, org_id: ORG, title: "Flyers", status: "todo", attachment_urls: [`${ORG}/tasks/${ID}/a.pdf`] }],
  };
  signInAs(db, "president");
});

describe.each([
  ["a document", () => removeDocument(request("DELETE", undefined, `?id=${ID}`))],
  ["a brand file", () => removeAsset(request("DELETE", undefined, `?org_id=${ORG}&id=${ID}`))],
  ["a task", () => removeTask(request("DELETE", undefined, `?id=${ID}`))],
  ["a file on a task", () => changeTask(request("PATCH", { id: ID, attachment_urls: [] }))],
])("removing %s", (_what, remove) => {
  it("leaves no file behind", async () => {
    queue(`${ORG}/a.pdf`, `${ORG}/a-v1.pdf`);
    expect((await remove()).status).toBe(200);
    expect([...state.stored]).toEqual([]);
    expect(state.queue).toEqual([]);
  });

  it("still works when storage doesn't answer, and the file stays on the list", async () => {
    queue(`${ORG}/a.pdf`);
    state.broken = true;
    expect((await remove()).status).toBe(200);
    expect(state.queue).toHaveLength(1);
    state.queue.forEach((f) => { f.tried = false; });
    state.broken = false;
    expect(await job()).toMatchObject({ removed: 1 });
    expect([...state.stored]).toEqual([]);
  });

  it("still works when the list can't be read", async () => {
    state.noQueue = true;
    expect((await remove()).status).toBe(200);
  });
});

it("a document that isn't there, or can't be removed, removes no file", async () => {
  queue();
  state.stored.add(`documents/${ORG}/other.pdf`);
  db.hidden = ["documents"];
  const res = await removeDocument(request("DELETE", undefined, `?id=${ID}&storage_path=${ORG}/other.pdf`));
  expect(res.status).toBe(404);
  expect(state.stored.size).toBe(1);
});

describe("the nightly clean-up", () => {
  it("empties a long list in batches", async () => {
    queue(...Array.from({ length: 220 }, (_, i) => `${ORG}/${i}.pdf`));
    expect(await job()).toMatchObject({ removed: 220 });
    expect(state.queue).toEqual([]);
  });

  it("fails, so staff hear about it, when files can't be removed", async () => {
    queue(`${ORG}/a.pdf`, `${ORG}/b.pdf`);
    state.broken = true;
    await expect(job()).rejects.toThrow("2 stored files could not be removed");
    expect(state.queue).toHaveLength(2);
  });
});
