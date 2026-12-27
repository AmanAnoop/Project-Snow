// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PhotoPreview } from "@/components/social/photo-preview";
import { useAlbumPhotos } from "@/hooks/use-album-photos";
import type { Photo } from "@/types";

type Row = Record<string, unknown>;
let rows: Row[];
let signed: string[][];
let failCounts: boolean;
/** A stand-in that applies the filters, the order and the "older than this one" rule for real. */
function client() {
  const from = () => {
    const tests: Array<(r: Row) => boolean> = [];
    let max = Infinity;
    let head = false;
    const query = {
      select: (_c: string, o?: { head?: boolean }) => { head = o?.head === true; return query; },
      eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return query; },
      or: (rule: string) => {
        const [, at, id] = /^created_at\.lt\."(.+)",and\(created_at\.eq\."\1",id\.lt\.(.+)\)$/.exec(rule)!;
        tests.push((r) => String(r.created_at) < at || (r.created_at === at && String(r.id) < id));
        return query;
      },
      order: () => query,
      limit: (n: number) => { max = n; return query; },
      then: (done: (r: unknown) => unknown) => {
        if (head && failCounts) return Promise.resolve({ data: null, count: null, error: { message: "x" } }).then(done);
        const found = rows.filter((r) => tests.every((t) => t(r))).sort((a, b) => (`${b.created_at}${b.id}` < `${a.created_at}${a.id}` ? -1 : 1));
        return Promise.resolve({ data: head ? null : found.slice(0, max), count: found.length, error: null }).then(done);
      },
    };
    return query;
  };
  return {
    from, auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    storage: { from: () => ({ createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://files.test/${path}` }, error: null }), createSignedUrls: async (paths: string[]) => { signed.push(paths); return { data: paths.map((path) => ({ path, signedUrl: `https://files.test/${path}`, error: null })), error: null }; } }) },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client(), createServiceClient: async () => client() }));
const { GET } = await import("@/app/api/photos/route");

const ORG = "11111111-1111-4111-8111-111111111111";
const ALBUM = "22222222-2222-4222-8222-222222222222";
const id = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, "0")}`;
const read = async (more: Record<string, string> = {}) => (await GET(new Request(`https://t.test/api/photos?${new URLSearchParams({ album_id: ALBUM, paged: "1", ...more })}`))).json();

beforeEach(() => {
  signed = []; failCounts = false;
  // 500 photos. Every ten share the same moment, as when they are added together.
  rows = Array.from({ length: 500 }, (_, n) => ({
    id: id(n), org_id: ORG, album_id: ALBUM, storage_path: `${ORG}/${n}.jpg`, url: "x", created_at: new Date(Date.UTC(2026, 0, 1) + Math.floor(n / 10) * 60_000).toISOString(),
    status: n % 5 === 0 ? "pending" : "approved", is_instagram_ready: n % 5 === 1, do_not_post: false }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("an album of 500 photos", () => {
  it("comes 48 at a time, newest first, each photo once", async () => {
    const seen: string[] = [];
    let next: string | null = "";
    let pages = 0;
    while (next !== null) {
      const page: { photos: Photo[]; next: string | null } = await read(next ? { after: next } : {});
      expect(page.photos.length).toBeLessThanOrEqual(48);
      seen.push(...page.photos.map((p) => p.id));
      next = page.next;
      pages += 1;
    }
    expect(pages).toBe(11);
    expect(seen).toHaveLength(500);
    expect(new Set(seen).size).toBe(500);
    expect(seen[0]).toBe(id(499));
  });
  it("asks storage for a page of links in one request", async () => {
    expect((await read()).photos[0].url).toBe(`https://files.test/${ORG}/499.jpg`);
    expect(signed).toHaveLength(1);
    expect(signed[0]).toHaveLength(48);
  });
  it("counts every tab on the first page, and pages each one by itself", async () => {
    const first = await read({ view: "pending" });
    expect(first.counts).toEqual({ photos: 500, pending: 100, instagram: 100, approved: 400 });
    expect(first.photos.every((p: Photo) => p.status === "pending")).toBe(true);
    expect((await read({ view: "pending", after: first.next })).counts).toBeUndefined();
  });
  it("is an error, not a wrong count, when it can't be counted", async () => {
    failCounts = true;
    expect((await GET(new Request(`https://t.test/api/photos?album_id=${ALBUM}&paged=1`))).status).toBe(500);
  });
  it("refuses a place in the list that isn't one", async () => {
    expect((await GET(new Request(`https://t.test/api/photos?album_id=${ALBUM}&paged=1&after=x`))).status).toBe(400);
  });
  it("still gives the plain list to screens that ask for it", async () => {
    const list = await (await GET(new Request(`https://t.test/api/photos?album_id=${ALBUM}&limit=5`))).json();
    expect(list).toHaveLength(5);
  });
});

describe("the album on screen", () => {
  const page = (from: number, next: string | null, counts?: object) => Response.json({ photos: [{ id: `p${from}`, status: "pending" }, { id: `p${from + 1}`, status: "approved" }], next, counts });
  it("adds the next page, once, and keeps the first when that fails", async () => {
    const answers = [() => page(1, "a", { photos: 4, pending: 1, instagram: 0, approved: 3 }), () => new Response(null, { status: 500 }), () => page(3, null)];
    const fetched = vi.fn(async () => answers.shift()!());
    vi.stubGlobal("fetch", fetched);
    const { result } = renderHook(() => useAlbumPhotos(ALBUM, "photos"));
    await waitFor(() => expect(result.current.photos).toHaveLength(2));
    await act(async () => { await result.current.loadMore(); });
    expect(result.current.photos).toHaveLength(2);
    expect(result.current.failed).toBe(true);
    await act(async () => { await Promise.all([result.current.loadMore(), result.current.loadMore()]); });
    expect(result.current.photos.map((p) => p.id)).toEqual(["p1", "p2", "p3", "p4"]);
    expect(result.current.hasMore).toBe(false);
    expect(fetched).toHaveBeenCalledTimes(3);
    expect(result.current.counts?.photos).toBe(4);
  });
  it("doesn't mix in a page of the album that was open before", async () => {
    let first: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn((url: string) => (url.includes("one") ? new Promise<Response>((resolve) => { first = resolve; }) : Promise.resolve(page(5, null)))));
    const { result, rerender } = renderHook(({ album }) => useAlbumPhotos(album, "photos"), { initialProps: { album: "one" } });
    rerender({ album: "two" });
    await waitFor(() => expect(result.current.photos.map((p) => p.id)).toEqual(["p5", "p6"]));
    await act(async () => { first(page(1, null)); });
    expect(result.current.photos.map((p) => p.id)).toEqual(["p5", "p6"]);
  });
});

it("shows a small preview, and the photo itself when a preview can't be made", () => {
  render(<div><PhotoPreview src="https://x.supabase.co/storage/v1/object/sign/photos/a.jpg?token=t" alt="Formal" sizes="25vw" /></div>);
  const img = screen.getByAltText("Formal") as HTMLImageElement;
  expect(img.src).toContain("/_next/image?");
  expect(img.getAttribute("loading")).toBe("lazy");
  fireEvent.error(img);
  expect((screen.getByAltText("Formal") as HTMLImageElement).src).toBe("https://x.supabase.co/storage/v1/object/sign/photos/a.jpg?token=t");
});
