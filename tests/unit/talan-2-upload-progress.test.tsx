// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UploadList } from "@/components/uploads/upload-list";
import { useUploads } from "@/hooks/use-uploads";
import { sendWithProgress, uploadToStorage } from "@/lib/client/upload";
import { refusalFor, UPLOAD_RULES, type UploadKind } from "@/lib/upload-rules";

const file = (name: string, type: string, mb = 0.1) => { const f = new File(["x"], name, { type }); Object.defineProperty(f, "size", { value: Math.round(mb * 1024 * 1024) }); return f; };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("every refusal says why", () => {
  it.each<[UploadKind, File, string | null]>([
    ["photo", file("a.jpg", "image/jpeg", 9), null],
    ["photo", file("a.jpg", "image/jpeg", 10.1), "Over 10 MB"],
    ["photo", file("a.svg", "image/svg+xml"), "JPG, PNG, WebP or GIF only"],
    ["photo", file("a.jpg", "image/jpeg", 0), "This file is empty"],
    ["document", file("a.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 49), null],
    ["document", file("a.pdf", "application/pdf", 51), "Over 50 MB"],
    ["document", file("a.zip", "application/zip"), "PDF, Word, Excel, text, JPG or PNG only"],
    // Some computers don't say what a file is. Its ending does.
    ["document", file("Bylaws.PDF", ""), null],
    ["document", file("bylaws", ""), "PDF, Word, Excel, text, JPG or PNG only"],
    ["brandFile", file("a.pdf", "application/pdf", 15.5), "Over 15 MB"],
    ["brandFile", file("a.gif", "image/gif"), "PDF, JPG or PNG only"],
  ])("%s %o", (kind, f, why) => expect(refusalFor(f, kind)).toBe(why));
  it("goes by what the storage takes", () => {
    // The buckets' own limits (migration 003). A rule can be stricter, never looser.
    expect(UPLOAD_RULES.photo.maxBytes).toBeLessThanOrEqual(10_485_760);
    expect(UPLOAD_RULES.document.maxBytes).toBeLessThanOrEqual(52_428_800);
    const photos = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    expect(Object.keys(UPLOAD_RULES.photo.types).every((t) => photos.includes(t))).toBe(true);
    for (const kind of ["document", "brandFile"] as const) for (const t of ["image/webp", "image/gif"]) expect(Object.keys(UPLOAD_RULES[kind].types)).not.toContain(t);
  });
});

/** A stand-in for the browser's request, driven by the test. */
class FakeRequest {
  static all: FakeRequest[] = [];
  upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
  onload?: () => void; onerror?: () => void; status = 0; responseText = ""; opened: string[] = []; headers: Record<string, string> = {}; body: unknown;
  constructor() { FakeRequest.all.push(this); }
  open(method: string, url: string) { this.opened = [method, url]; }
  setRequestHeader(name: string, value: string) { this.headers[name] = value; }
  send(body: unknown) { this.body = body; }
  answer(status: number, body: string) { this.status = status; this.responseText = body; this.onload?.(); }
}
beforeEach(() => { FakeRequest.all = []; vi.stubGlobal("XMLHttpRequest", FakeRequest); });

describe("sending a file", () => {
  it("says how much has gone, then the answer", async () => {
    const seen: number[] = [];
    const sent = sendWithProgress("/api/photos/upload", new FormData(), (n) => seen.push(n));
    FakeRequest.all[0].upload.onprogress!({ lengthComputable: true, loaded: 50, total: 200 });
    FakeRequest.all[0].answer(201, '{"storagePath":"o/a.jpg"}');
    expect(await sent).toEqual({ ok: true, data: { storagePath: "o/a.jpg" } });
    expect(seen).toEqual([25]);
  });
  it.each([
    [400, '{"error":"Over 10 MB"}', "Over 10 MB"],
    [413, "<html>", "This file is too large to send. Choose a smaller copy."],
    [500, "", "The upload didn't finish. Try again."],
  ])("gives the reason for a %i", async (status, body, error) => {
    const sent = sendWithProgress("/x", new FormData(), () => {});
    FakeRequest.all[0].answer(status, body);
    expect(await sent).toEqual({ ok: false, error });
  });
  it("says when the connection dropped", async () => {
    const sent = sendWithProgress("/x", new FormData(), () => {});
    FakeRequest.all[0].onerror!();
    expect(await sent).toEqual({ ok: false, error: "The connection dropped. Try again." });
  });
  it("sends straight to storage with a link made for that one file", async () => {
    const createSignedUploadUrl = vi.fn(async () => ({ data: { signedUrl: "https://s.test/upload?token=t", token: "t", path: "o/a.pdf" }, error: null }));
    const sent = uploadToStorage({ storage: { from: () => ({ createSignedUploadUrl }) } } as never, "documents", "o/a.pdf", file("a.pdf", "application/pdf"), () => {});
    await waitFor(() => expect(FakeRequest.all).toHaveLength(1));
    expect(FakeRequest.all[0].opened).toEqual(["PUT", "https://s.test/upload?token=t"]);
    expect(FakeRequest.all[0].headers).toEqual({ "x-upsert": "false" });
    expect((FakeRequest.all[0].body as FormData).get("")).toBeInstanceOf(File);
    FakeRequest.all[0].answer(200, '{"Key":"x"}');
    expect(await sent).toEqual({ ok: true, data: { path: "o/a.pdf" } });
  });
});

describe("a list of uploads", () => {
  const start = (send: (file: File, album: string, progress: (n: number) => void) => Promise<void>) => renderHook(() => useUploads<string>({ kind: "photo", send }));
  it("sends one after another, and one refused or failed file doesn't stop the rest", async () => {
    const send = vi.fn(async (f: File, _album: string, progress: (n: number) => void) => { progress(40); if (f.name === "b.jpg") throw new Error("The connection dropped. Try again."); });
    const { result } = start(send);
    let done: { saved: number } | undefined;
    await act(async () => { done = await result.current.add([file("a.jpg", "image/jpeg"), file("big.jpg", "image/jpeg", 30), file("b.jpg", "image/jpeg"), file("c.jpg", "image/jpeg")], "A", "Formal"); });
    expect(done).toEqual({ saved: 2 });
    expect(result.current.items.map((i) => [i.name, i.state, i.reason])).toEqual([["a.jpg", "saved", null], ["big.jpg", "refused", "Over 10 MB"], ["b.jpg", "failed", "The connection dropped. Try again."], ["c.jpg", "saved", null]]);
    expect(send).toHaveBeenCalledTimes(3);
    send.mockImplementation(async () => {});
    await act(async () => { await result.current.retry(result.current.items[2].id); });
    expect(result.current.items[2].state).toBe("saved");
  });
  it("tries a file again in the album it was picked for, whatever is open now", async () => {
    let fails = true;
    const send = vi.fn(async (_f: File, _album: string) => { if (fails) throw new Error("The connection dropped. Try again."); });
    const { result } = start(send);
    await act(async () => { await result.current.add([file("a.jpg", "image/jpeg")], "A", "Formal"); });
    await act(async () => { await result.current.add([file("b.jpg", "image/jpeg")], "B", "Retreat"); });
    fails = false;
    let back: string | null = null;
    await act(async () => { back = await result.current.retry(result.current.items[0].id); });
    expect(send.mock.calls.map(([f, album]) => [f.name, album])).toEqual([["a.jpg", "A"], ["b.jpg", "B"], ["a.jpg", "A"]]);
    expect(back).toBe("A");
    expect(result.current.items.map((i) => [i.name, i.place, i.state])).toEqual([["a.jpg", "Formal", "saved"], ["b.jpg", "Retreat", "failed"]]);
  });
  it("shows a bar for each file, the reason, and a way to try again only where that helps", () => {
    const retry = vi.fn();
    const list = (first: "sending" | "saved") => <UploadList onRetry={retry} onClear={vi.fn()} items={[
      { id: "1", name: "a.jpg", place: "Formal", state: first, progress: 40, reason: null }, { id: "2", name: "big.jpg", place: "Formal", state: "refused", progress: 0, reason: "Over 10 MB" },
      { id: "3", name: "b.jpg", place: "Retreat", state: "failed", progress: 0, reason: "The connection dropped. Try again." }]} />;
    const { rerender } = render(list("sending"));
    expect(screen.getByRole("progressbar", { name: "a.jpg" }).getAttribute("aria-valuenow")).toBe("40");
    expect(screen.getByText("Over 10 MB")).toBeTruthy();
    expect(screen.getByText(/Retreat/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Try again/ })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Clear the list" })).toBeNull();
    rerender(list("saved"));
    fireEvent.click(screen.getByRole("button", { name: "Try again: b.jpg" }));
    expect(retry).toHaveBeenCalledWith("3");
    expect(screen.getByRole("button", { name: "Clear the list" })).toBeTruthy();
  });
});
