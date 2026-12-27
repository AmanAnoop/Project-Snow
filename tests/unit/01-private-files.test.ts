import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createPrivateFileLink, createPrivateFileLinks, privateFilePath, uploadPrivateFile } from "@/lib/supabase/private-files";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

function client() {
  const createSignedUrl = vi.fn(async (path: string, seconds: number) => ({ data: { signedUrl: `https://files.test/${path}?t=${seconds}` }, error: null }));
  const createSignedUrls = vi.fn(async (paths: string[]) => ({
    data: paths.map((path) => ({ path, signedUrl: `https://files.test/${path}`, error: null })), error: null,
  }));
  const upload = vi.fn(async (path: string) => ({ data: { path }, error: null as null | { message: string } }));
  const getPublicUrl = vi.fn();
  const from = vi.fn(() => ({ createSignedUrl, createSignedUrls, upload, getPublicUrl }));
  return { supabase: { storage: { from } } as unknown as SupabaseClient, createSignedUrl, createSignedUrls, upload, getPublicUrl };
}

describe("privateFilePath", () => {
  it("reads a path, and the public or signed links saved in older rows", () => {
    expect(privateFilePath("receipts", `${ORG}/a b.pdf`)).toBe(`${ORG}/a b.pdf`);
    expect(privateFilePath("receipts", `https://x.supabase.co/storage/v1/object/public/receipts/${ORG}/a%20b.pdf`)).toBe(`${ORG}/a b.pdf`);
    expect(privateFilePath("receipts", `https://x.supabase.co/storage/v1/object/sign/receipts/${ORG}/a.pdf?token=z`)).toBe(`${ORG}/a.pdf`);
    expect(privateFilePath("documents", `storage:documents/${ORG}/a.pdf`)).toBe(`${ORG}/a.pdf`);
  });

  it("refuses links to another bucket or site, and paths that climb", () => {
    for (const bad of [
      `https://x.supabase.co/storage/v1/object/public/photos/${ORG}/a.pdf`,
      "https://drive.google.com/receipts/file.pdf",
      `storage:photos/${ORG}/a.pdf`,
      // Read the same way in the database (stored_file_path, migration 325).
      `https://x.supabase.co/storage/v1/object/public/receipts/${ORG}/a/../b.pdf`,
      `https://x.supabase.co/storage/v1/object/public/receipts/${ORG}/a/%2e%2e/b.pdf`,
      `https://x.supabase.co/storage/v1/object/public/receipts/${ORG}\\b.pdf`,
      `https://x.supabase.co/storage/v1/object/public/receipts/${ORG}/a\tb.pdf`,
      `${ORG}/../${OTHER}/a.pdf`, `${ORG}/%2e%2e/a.pdf`, `/${ORG}/a.pdf`, `${ORG}//a.pdf`, `${ORG}\\a.pdf`, "", null, undefined,
      `https://x.supabase.co/storage/v1/object/public/receipts/${ORG}/%E0%A4%A`,
    ]) expect(privateFilePath("receipts", bad), String(bad)).toBeNull();
  });
});

describe("createPrivateFileLink", () => {
  it("gives a link that ends after ten minutes", async () => {
    const c = client();
    const r = await createPrivateFileLink(c.supabase, { bucket: "receipts", stored: `${ORG}/a.pdf`, owner: { orgId: ORG }, canView: true });
    expect(r).toMatchObject({ ok: true });
    expect(c.createSignedUrl).toHaveBeenCalledWith(`${ORG}/a.pdf`, 600);
  });

  it("never makes a link when the person may not view the file", async () => {
    const c = client();
    for (const canView of [false, async () => false, undefined as unknown as boolean, "yes" as unknown as boolean]) {
      expect(await createPrivateFileLink(c.supabase, { bucket: "documents", stored: `${ORG}/a.pdf`, owner: { orgId: ORG }, canView })).toMatchObject({ ok: false, status: 403 });
    }
    expect(c.createSignedUrl).not.toHaveBeenCalled();
  });

  it("never makes a link to another chapter's file", async () => {
    const c = client();
    for (const stored of [`${OTHER}/a.pdf`, `travel/${OTHER}/a.pdf`, `event-covers/${OTHER}/a.png`, `${ORG}x/a.pdf`]) {
      expect(await createPrivateFileLink(c.supabase, { bucket: "documents", stored, owner: { orgId: ORG }, canView: true }), stored).toMatchObject({ ok: false, status: 404 });
    }
    expect(c.createSignedUrl).not.toHaveBeenCalled();
  });

  it("accepts the travel and event cover folders, and a person's own GreekMatch folder", async () => {
    const c = client();
    for (const stored of [`travel/${ORG}/t/a.pdf`, `event-covers/${ORG}/a.png`]) {
      expect(await createPrivateFileLink(c.supabase, { bucket: "photos", stored, owner: { orgId: ORG }, canView: true })).toMatchObject({ ok: true });
    }
    expect(await createPrivateFileLink(c.supabase, { bucket: "photos", stored: "greekmatch/u1/a.png", owner: { userId: "u1" }, canView: true })).toMatchObject({ ok: true });
    expect(await createPrivateFileLink(c.supabase, { bucket: "photos", stored: "greekmatch/u2/a.png", owner: { userId: "u1" }, canView: true })).toMatchObject({ ok: false });
  });

  it("caps a link at one hour", async () => {
    const c = client();
    await createPrivateFileLink(c.supabase, { bucket: "photos", stored: `${ORG}/a.png`, owner: { orgId: ORG }, canView: true, expiresInSeconds: 999_999 });
    expect(c.createSignedUrl).toHaveBeenCalledWith(`${ORG}/a.png`, 3600);
  });
});

describe("createPrivateFileLinks", () => {
  it("keeps the order and leaves out files from another chapter", async () => {
    const c = client();
    const r = await createPrivateFileLinks(c.supabase, { bucket: "photos", stored: [`${ORG}/1.png`, `${OTHER}/2.png`, null, `${ORG}/3.png`], owner: { orgId: ORG }, canView: true });
    expect(r).toEqual([`https://files.test/${ORG}/1.png`, null, null, `https://files.test/${ORG}/3.png`]);
    expect(c.createSignedUrls).toHaveBeenCalledWith([`${ORG}/1.png`, `${ORG}/3.png`], 600);
  });

  it("makes nothing when the person may not view them", async () => {
    const c = client();
    expect(await createPrivateFileLinks(c.supabase, { bucket: "photos", stored: [`${ORG}/1.png`], owner: { orgId: ORG }, canView: false })).toEqual([null]);
    expect(c.createSignedUrls).not.toHaveBeenCalled();
  });
});

describe("uploadPrivateFile", () => {
  it("returns the path to save, never a public link", async () => {
    const c = client();
    expect(await uploadPrivateFile(c.supabase, { bucket: "receipts", path: `${ORG}/a.pdf`, file: new Blob(["x"]), owner: { orgId: ORG } })).toEqual({ ok: true, path: `${ORG}/a.pdf` });
    expect(c.getPublicUrl).not.toHaveBeenCalled();
  });

  it("sends a content type only when there is one", async () => {
    const c = client();
    await uploadPrivateFile(c.supabase, { bucket: "receipts", path: `${ORG}/a.pdf`, file: new ArrayBuffer(1), owner: { orgId: ORG } });
    await uploadPrivateFile(c.supabase, { bucket: "receipts", path: `${ORG}/b.pdf`, file: new ArrayBuffer(1), owner: { orgId: ORG }, contentType: "application/pdf" });
    const options = (c.upload.mock.calls as unknown as unknown[][]).map((call) => call[2]);
    expect(options).toStrictEqual([{ upsert: false }, { upsert: false, contentType: "application/pdf" }]);
  });

  it("explains a failed upload in plain words", async () => {
    const c = client();
    c.upload.mockResolvedValueOnce({ data: null as never, error: { message: "mime type text/html is not supported" } });
    const r = await uploadPrivateFile(c.supabase, { bucket: "receipts", path: `${ORG}/a.html`, file: new Blob(["x"]), owner: { orgId: ORG } });
    expect(r).toMatchObject({ ok: false });
    expect(JSON.stringify(r)).not.toContain("mime");
  });
});
