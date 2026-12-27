"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { Download, Upload } from "lucide-react";
import toast from "react-hot-toast";
import { createClient } from "@/lib/supabase/client";
import { mutate, type MutateResult } from "@/lib/client/mutate";
import { Button, Modal } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { formatBytes } from "@/components/documents/document-card";
import type { Document } from "@/types";

interface DocumentVersion {
  id: string;
  version: number;
  created_at: string;
}

interface DocumentVersionHistoryProps {
  doc: Document;
  orgId: string;
  /** May save a new version. Everyone who can read the document sees its history. */
  canManage: boolean;
  open: boolean;
  onClose: () => void;
  onUpdated: () => void;
}

export function DocumentVersionHistory({ doc, orgId, canManage, open, onClose, onUpdated }: DocumentVersionHistoryProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [failed, setFailed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [unsure, setUnsure] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const currentVersion = doc.version ?? 1;

  const load = useCallback(async () => {
    const { data, error } = await createClient()
      .from("document_versions")
      .select("id, version, created_at")
      .eq("document_id", doc.id)
      .order("version", { ascending: false });
    setFailed(Boolean(error));
    setVersions((data ?? []) as DocumentVersion[]);
  }, [doc.id]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  async function download(version: DocumentVersion) {
    setOpening(version.id);
    const params = new URLSearchParams({ org_id: orgId, document_id: doc.id, version_id: version.id });
    const res = await fetch(`/api/documents/signed-url?${params}`).catch(() => null);
    const link = await res?.json().catch(() => null);
    setOpening(null);
    if (res?.ok && link?.url) window.open(link.url, "_blank", "noopener");
    else toast.error(link?.error ?? "Couldn't open that version. Try again.");
  }

  /** Whether the document, or its history, holds this file. Null when that can't be read. */
  async function isSaved(path: string): Promise<boolean | null> {
    const db = createClient();
    const [now, before] = await Promise.all([
      db.from("documents").select("storage_path").eq("id", doc.id).maybeSingle(),
      db.from("document_versions").select("storage_path").eq("document_id", doc.id),
    ]).catch(() => [{ data: null, error: true }, { data: null, error: true }] as const);
    if (now.error || before.error || !now.data) return null;
    return [now.data, ...(before.data ?? [])].some((row) => (row as { storage_path: string }).storage_path === path);
  }

  async function uploadNewVersion(file: File) {
    setUploading(true);
    setUnsure(false);
    const files = createClient().storage.from("documents");
    const path = `${orgId}/${Date.now()}-v${currentVersion + 1}-${file.name}`;
    const { data: stored, error } = await files.upload(path, file, { upsert: false });
    if (error || !stored) {
      setUploading(false);
      toast.error("Couldn't upload that file. Check its type and size, then try again.");
      return;
    }
    // The old version goes into the history and the document moves on in one step, or neither.
    const save = () => mutate(`/api/documents/${doc.id}/version`, {
      body: { orgId, storagePath: stored.path, expectedVersion: currentVersion, fileSizeBytes: file.size, mimeType: file.type },
    }, { silent: true, failure: "The new version wasn't saved. Try again." });
    const refused = (r: MutateResult<unknown>) => !r.ok && r.status >= 400 && r.status < 500;

    let result = await save();
    let inUse: boolean | null = result.ok ? true : refused(result) ? false : null;
    if (inUse === null) {
      // No clear answer, so it may have been saved. Sending the same save again is safe: the database answers with what it has.
      result = await save();
      if (result.ok) inUse = true;
      else if (refused(result)) inUse = await isSaved(stored.path);
    }
    if (inUse === false) await files.remove([stored.path]);
    setUploading(false);
    if (inUse === null) { setUnsure(true); return; }
    if (inUse === false) { toast.error(result.ok ? "The new version wasn't saved. Try again." : result.error); return; }
    toast.success(`Uploaded version ${currentVersion + 1}`);
    onUpdated();
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Version history — ${doc.title}`}
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}
    >
      <div className="space-y-4">
        <div className="p-3 rounded-lg bg-greek-50 dark:bg-greek-950/20 border border-greek-200 text-sm">
          <span className="font-medium">Current:</span> v{currentVersion}
        </div>

        {failed ? (
          <p role="alert" className="text-sm">Couldn&apos;t load the older versions. <button type="button" className="underline" onClick={() => { void load(); }}>Try again</button></p>
        ) : versions.length === 0 ? (
          <p className="text-sm text-muted-foreground">No older versions.</p>
        ) : (
          <ul className="space-y-2 max-h-48 overflow-y-auto">
            {versions.map((v) => (
              <li key={v.id} className="flex items-center justify-between p-2 rounded-lg border border-border text-sm">
                <span>v{v.version} · replaced {formatDate(v.created_at)}</span>
                <Button size="sm" variant="ghost" icon={<Download size={14} />} loading={opening === v.id} onClick={() => { void download(v); }} aria-label={`Download version ${v.version}`}>
                  Download
                </Button>
              </li>
            ))}
          </ul>
        )}

        {unsure && (
          <p role="status" className="text-sm">We can&apos;t tell yet whether version {currentVersion + 1} was saved. Close this and reload the page to see, before you upload it again.</p>
        )}

        {canManage && (
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="w-full border-2 border-dashed rounded-xl p-4 text-center hover:border-greek-300"
          >
            <Upload size={20} aria-hidden className="mx-auto text-muted-foreground mb-1" />
            <span className="block text-sm font-medium">{uploading ? "Uploading…" : "Upload new version"}</span>
            <span className="block text-xs text-muted-foreground">The current file ({formatBytes(doc.file_size_bytes)}) stays in the history</span>
          </button>
        )}
        <input ref={fileRef} type="file" aria-label="New version file" className="hidden" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void uploadNewVersion(file);
        }} />
      </div>
    </Modal>
  );
}
