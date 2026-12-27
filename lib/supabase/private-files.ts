import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Files in the private buckets. Save the file's PATH in the database, never a
 * link: `getPublicUrl` on these buckets gives an address that does not open.
 * When someone wants to see the file, check they may, then make a short link.
 *
 *   // Saving
 *   const up = await uploadPrivateFile(supabase, { bucket: "receipts", path: `${orgId}/${crypto.randomUUID()}.pdf`, file, owner: { orgId } });
 *   if (!up.ok) return jsonError(up.error, up.status);
 *   await supabase.from("reimbursements").insert({ org_id: orgId, receipt_url: up.path });
 *
 *   // Opening
 *   const link = await createPrivateFileLink(supabase, {
 *     bucket: "receipts", stored: row.receipt_url, owner: { orgId: row.org_id },
 *     canView: row.member_id === myMemberId || canViewReimbursementReceipt(role),
 *   });
 *   if (!link.ok) return jsonError(link.error, link.status);
 *
 * `canView` is required because the storage rules only ask "is this person in
 * the chapter?". They do not know that a document is officers-only. Take
 * `owner` from the record that was read, not from the request.
 *
 * Older rows hold a full link instead of a path; both are understood.
 * For a page anyone can open (an event cover), pass the service client and
 * only the exact file that page shows.
 */
export type PrivateBucket = "photos" | "documents" | "receipts";

/** The chapter a file belongs to, or the person (GreekMatch photos). */
export type FileOwner = { orgId: string } | { userId: string };

type Failure = { ok: false; error: string; status: number };

const DEFAULT_SECONDS = 10 * 60;
const MAX_SECONDS = 60 * 60;
const NOT_FOUND: Failure = { ok: false, error: "We couldn't find that file.", status: 404 };

function isCleanPath(path: string): boolean {
  if (/[\\\u0000-\u001f]/.test(path) || /%2e|%2f|%5c/i.test(path)) return false;
  return path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/** The path inside the bucket, from a saved path or an older saved link. Null when it is neither. Reads what `stored_file_path` in the database (migration 325) reads. */
export function privateFilePath(bucket: PrivateBucket, stored: string | null | undefined): string | null {
  let path = stored?.trim() ?? "";
  if (/^https?:\/\//i.test(path)) {
    // An address that climbs or hides a separator is refused before the browser's rules tidy it. The database does the same.
    const raw = path.split(/[?#]/)[0];
    if (/[\\\u0000-\u001f]/.test(path) || raw.split("/").some((part) => /^(?:\.|%2e){1,2}$/i.test(part))) return null;
    try {
      const match = new URL(path).pathname.match(/^\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/);
      if (!match || match[1] !== bucket) return null;
      path = decodeURIComponent(match[2]);
    } catch {
      return null;
    }
  } else if (path.startsWith("storage:")) {
    if (!path.startsWith(`storage:${bucket}/`)) return null;
    path = path.slice(`storage:${bucket}/`.length);
  }
  return path && isCleanPath(path) ? path : null;
}

/** Same folder rules as `storage_object_org_id` in migration 063. */
function belongsTo(path: string, bucket: PrivateBucket, owner: FileOwner): boolean {
  const parts = path.split("/");
  if ("userId" in owner) {
    return bucket === "photos" && parts.length > 2 && parts[0] === "greekmatch" && parts[1] === owner.userId;
  }
  const folder = parts[0] === "travel" || parts[0] === "event-covers" ? 1 : 0;
  return parts.length > folder + 1 && Boolean(owner.orgId) && parts[folder] === owner.orgId;
}

/** The path of a stored file, when it is this owner's. Null otherwise. Use it to check a path before saving it. */
export function privatePathOf(bucket: PrivateBucket, stored: string | null | undefined, owner: FileOwner): string | null {
  const path = privateFilePath(bucket, stored);
  return path && belongsTo(path, bucket, owner) ? path : null;
}

type CanView = boolean | (() => boolean | Promise<boolean>);

async function allowed(canView: CanView): Promise<boolean> {
  return (typeof canView === "function" ? await canView() : canView) === true;
}

function lifetime(seconds: number | undefined): number {
  return Math.min(MAX_SECONDS, Math.max(1, Math.floor(seconds ?? DEFAULT_SECONDS)));
}

interface LinkOptions {
  bucket: PrivateBucket;
  owner: FileOwner;
  /** The answer to "may this person see this file?". Anything but true refuses. */
  canView: CanView;
  /** Ten minutes unless set; never more than an hour. */
  expiresInSeconds?: number;
}

/** A short-lived link to one private file, after the access check. */
export async function createPrivateFileLink(
  supabase: SupabaseClient,
  options: LinkOptions & { stored: string | null | undefined },
): Promise<{ ok: true; url: string } | Failure> {
  if (!(await allowed(options.canView))) return { ok: false, error: "You don't have permission to open this file.", status: 403 };
  const path = privatePathOf(options.bucket, options.stored, options.owner);
  if (!path) return NOT_FOUND;
  const { data, error } = await supabase.storage.from(options.bucket).createSignedUrl(path, lifetime(options.expiresInSeconds));
  if (error || !data?.signedUrl) {
    console.error("[files] link failed", options.bucket, error?.message);
    return { ok: false, error: "Couldn't open that file. Try again.", status: 502 };
  }
  return { ok: true, url: data.signedUrl };
}

/** Links for a list (a photo album) in one request. Null where a file is missing or not theirs. */
export async function createPrivateFileLinks(
  supabase: SupabaseClient,
  options: LinkOptions & { stored: Array<string | null | undefined> },
): Promise<Array<string | null>> {
  if (!(await allowed(options.canView))) return options.stored.map(() => null);
  const paths = options.stored.map((stored) => privatePathOf(options.bucket, stored, options.owner));
  const wanted = [...new Set(paths.filter((p): p is string => p !== null))];
  if (wanted.length === 0) return paths.map(() => null);
  const { data, error } = await supabase.storage.from(options.bucket).createSignedUrls(wanted, lifetime(options.expiresInSeconds));
  if (error) console.error("[files] links failed", options.bucket, error.message);
  const byPath = new Map((data ?? []).map((row) => [row.path, row.error ? null : row.signedUrl]));
  return paths.map((path) => (path ? byPath.get(path) || null : null));
}

/** Uploads to a private bucket and returns the path to save. Never replaces an existing file. */
export async function uploadPrivateFile(
  supabase: SupabaseClient,
  options: { bucket: PrivateBucket; path: string; file: Blob | ArrayBuffer; owner: FileOwner; /** Needed for an ArrayBuffer; a File knows its own. */ contentType?: string },
): Promise<{ ok: true; path: string } | Failure> {
  if (!isCleanPath(options.path) || !belongsTo(options.path, options.bucket, options.owner)) return NOT_FOUND;
  const { data, error } = await supabase.storage.from(options.bucket)
    .upload(options.path, options.file, { upsert: false, ...(options.contentType ? { contentType: options.contentType } : {}) });
  if (error || !data) {
    console.error("[files] upload failed", options.bucket, error?.message);
    return { ok: false, error: "Couldn't upload that file. Check its type and size, then try again.", status: 400 };
  }
  return { ok: true, path: data.path };
}
