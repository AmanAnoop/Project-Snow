"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  Download, Folder, FolderPlus, Upload,
} from "lucide-react";
import toast from "react-hot-toast";
import { createClient } from "@/lib/supabase/client";
import {
  Button, Card, EmptyState, ErrorState, Modal,
  Input, PageHeader, SearchInput, Select, Tabs, useConfirm, ProgressBar, OutOfDate,
} from "@/components/ui";
import { formatDate, downloadCsv } from "@/lib/utils";
import type { Document } from "@/types";
import { formatBytes } from "@/components/documents/document-card";
import { DocumentTable } from "@/components/documents/document-table";
import { DocumentVersionHistory } from "@/components/documents/document-version-history";
import { usePermissions } from "@/hooks/use-permissions";
import { useOrg } from "@/hooks/use-org";
import { uploadToStorage } from "@/lib/client/upload";
import { refusalFor } from "@/lib/upload-rules";

const CATEGORIES = [
  "General", "Bylaws & governance", "Risk & compliance",
  "Finance", "Recruitment", "New member education",
  "Housing", "Events", "Waivers & forms", "Alumni",
];

export default function DocumentsPage() {
  const confirm = useConfirm();
  const supabase = createClient();
  const { orgId, userId } = useOrg();
  const { can, loading: permLoading } = usePermissions();
  const [docs, setDocs] = useState<Document[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState("all");
  const [folderId, setFolderId] = useState<string | null>(null);
  const [folders, setFolders] = useState<Array<{ id: string; name: string }>>([]);
  const [folderOpen, setFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [query, setQuery] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [uploadForm, setUploadForm] = useState({
    title: "", category: "General", isPrivate: false, folderId: "",
  });
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [versionDoc, setVersionDoc] = useState<Document | null>(null);

  const canManageDocs = !permLoading && can("manage_documents");

  const loadFolders = useCallback(async (oid: string) => {
    const res = await fetch(`/api/document-folders?org_id=${encodeURIComponent(oid)}`);
    if (res.ok) setFolders(await res.json());
  }, []);

  const load = useCallback(async (oid: string) => {
    setLoading(true);
    setFailed(false);
    try {
      const res = await fetch(`/api/documents?org_id=${encodeURIComponent(oid)}`);
      if (!res.ok) throw new Error(String(res.status));
      setDocs(((await res.json()) ?? []) as Document[]);
      await loadFolders(oid);
    } catch {
      setFailed(true);
      toast.error("The documents didn't load. Try again.");
    }
    setLoading(false);
  }, [loadFolders]);

  useEffect(() => {
    if (orgId) load(orgId);
  }, [orgId, load]);

  const categories = [...new Set(docs.map((d) => d.category))];

  const filtered = docs.filter((d) => {
    const q = query.toLowerCase();
    const matchesQuery = !q || d.title.toLowerCase().includes(q) || d.category.toLowerCase().includes(q);
    const matchesTab = tab === "all" || d.category === tab;
    const matchesFolder = !folderId || d.folder_id === folderId;
    return matchesQuery && matchesTab && matchesFolder;
  });

  async function createFolder() {
    if (!orgId || !newFolderName.trim()) return;
    const res = await fetch("/api/document-folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, name: newFolderName.trim() }),
    });
    if (!res.ok) {
      toast.error((await res.json()).error ?? "Failed");
      return;
    }
    const created = (await res.json()) as { id: string; name: string };
    toast.success("Folder created");
    setFolderOpen(false);
    setNewFolderName("");
    setFolders((prev) => [...prev, created]);
    setFolderId(created.id);
    setUploadForm((f) => ({ ...f, folderId: created.id }));
  }

  async function moveToFolder(docId: string, targetFolderId: string | null) {
    if (!orgId) return;
    const res = await fetch("/api/documents", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: docId, orgId, folderId: targetFolderId }),
    });
    if (!res.ok) {
      toast.error("Could not move document");
      return;
    }
    toast.success("Document moved");
    load(orgId);
  }

  async function uploadDocument() {
    if (!orgId || !userId || !selectedFile || !uploadForm.title) return;
    setUploading(true);
    setUploadError(null);

    setUploadPercent(0);
    const path = `${orgId}/${Date.now()}-${selectedFile.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    const sent = await uploadToStorage(supabase, "documents", path, selectedFile, setUploadPercent).catch(() => null);
    if (!sent?.ok) {
      setUploadError(sent?.error ?? "The upload didn't finish. Try again.");
      setUploading(false);
      return;
    }
    const stored = sent.data;

    const res = await fetch("/api/documents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgId,
        title: uploadForm.title,
        category: uploadForm.category,
        storagePath: stored.path,
        url: null,
        fileSizeBytes: selectedFile.size,
        mimeType: selectedFile.type,
        isPrivate: uploadForm.isPrivate,
        folderId: uploadForm.folderId || folderId || null,
      }),
    });

    setUploading(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      await supabase.storage.from("documents").remove([stored.path]);
      setUploadError(data.error ?? "Failed to save document");
      return;
    }
    toast.success("Document saved");
    setUploadError(null);
    setUploadOpen(false);
    setSelectedFile(null);
    setUploadForm({ title: "", category: "General", isPrivate: false, folderId: "" });
    load(orgId);
  }

  async function deleteDocument(id: string) {
    if (!(await confirm({ title: "Delete this document?", description: "This can't be undone.", confirmLabel: "Delete document", danger: true }))) return;
    const res = await fetch(`/api/documents?${new URLSearchParams({ id })}`, { method: "DELETE" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(err.error ?? "Delete failed");
      return;
    }
    setDocs((prev) => prev.filter((d) => d.id !== id));
    toast.success("Document deleted");
  }

  function exportList() {
    downloadCsv("documents.csv", filtered.map((d) => ({
      Title: d.title,
      Category: d.category,
      "File size": formatBytes(d.file_size_bytes),
      "Uploaded": formatDate(d.created_at),
      URL: d.url,
    })));
  }

  const tabItems = [
    { id: "all", label: "All", count: docs.length },
    ...categories.map((cat) => ({ id: cat, label: cat, count: docs.filter((d) => d.category === cat).length })),
  ];

  return (
    <div className="ds-page-stack">
      <PageHeader
        title="Documents"
        description={`${docs.length} document${docs.length !== 1 ? "s" : ""} stored`}
        action={
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" icon={<Download size={14} />} onClick={exportList}>Export list</Button>
            {canManageDocs && (
              <>
                <Button variant="secondary" size="sm" icon={<FolderPlus size={14} />} onClick={() => setFolderOpen(true)}>New folder</Button>
                <Button size="sm" icon={<Upload size={14} />} onClick={() => setUploadOpen(true)}>Upload</Button>
              </>
            )}
          </div>
        }
      />
      <OutOfDate show={failed && docs.length > 0} onRetry={() => { void (orgId && load(orgId)); }} />

      <div className="flex gap-2 flex-wrap items-center">
        <button
          type="button"
          onClick={() => setFolderId(null)}
          aria-pressed={!folderId}
          className={`min-h-11 text-xs px-3 py-1.5 rounded-full border ${!folderId ? "bg-greek-700 border-greek-700 text-white dark:bg-greek-600 dark:border-greek-600" : "border-border bg-card text-foreground hover:border-greek-400"}`}
        >
          All folders
        </button>
        {folders.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFolderId(f.id)}
            aria-pressed={folderId === f.id}
            className={`min-h-11 text-xs px-3 py-1.5 rounded-full border flex items-center gap-1 ${folderId === f.id ? "bg-greek-700 border-greek-700 text-white dark:bg-greek-600 dark:border-greek-600" : "border-border bg-card text-foreground hover:border-greek-400"}`}
          >
            <Folder size={12} /> {f.name}
            <span className="opacity-80">({docs.filter((d) => d.folder_id === f.id).length})</span>
          </button>
        ))}
        {canManageDocs && (
          <button
            type="button"
            onClick={() => setFolderOpen(true)}
            className="min-h-11 text-xs px-3 py-1.5 rounded-full border border-dashed border-border text-muted-foreground hover:border-greek-400 flex items-center gap-1"
          >
            <FolderPlus size={12} /> New folder
          </button>
        )}
      </div>

      <div className="overflow-x-auto scrollbar-hide">
        <Tabs tabs={tabItems.slice(0, 8)} active={tab} onChange={setTab} />
      </div>

      <SearchInput value={query} onChange={setQuery} placeholder="Search documents..." />

      {loading ? (
        <div className="grid sm:grid-cols-2 gap-3">
          {[1,2,3,4].map((i) => <Card key={i} className="h-20 animate-pulse bg-surface-2 border-0">&nbsp;</Card>)}
        </div>
      ) : failed && docs.length === 0 ? (
        <ErrorState title="The documents didn't load" onRetry={() => { void (orgId && load(orgId)); }} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Folder size={24} />}
          title="No documents"
          description="Upload bylaws, risk forms, waivers, and other chapter documents."
          action={canManageDocs ? <Button size="sm" icon={<Upload size={14} />} onClick={() => setUploadOpen(true)}>Upload document</Button> : undefined}
        />
      ) : (
        <DocumentTable
          docs={filtered}
          folders={folders}
          onMoveFolder={canManageDocs ? moveToFolder : undefined}
          onDownload={async (doc) => {
            if (doc.url) { window.open(doc.url, "_blank", "noopener"); return; }
            const res = await fetch(`/api/documents/signed-url?${new URLSearchParams({ document_id: doc.id, org_id: orgId ?? "" })}`);
            const link = await res.json().catch(() => ({}));
            if (res.ok) window.open(link.url, "_blank", "noopener");
            else toast.error(link.error ?? "Couldn't open that file. Try again.");
          }}
          onVersions={setVersionDoc}
          onDelete={canManageDocs ? deleteDocument : undefined}
        />
      )}

      {/* Upload modal */}
      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload document"
        footer={
          <>
            <Button variant="secondary" onClick={() => setUploadOpen(false)}>Cancel</Button>
            <Button onClick={uploadDocument} loading={uploading} disabled={!selectedFile || !uploadForm.title}>
              Upload
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div
            onClick={() => fileRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${selectedFile ? "border-greek-400 bg-greek-50 dark:bg-greek-950/20" : "border-border hover:border-greek-300"}`}
          >
            <Upload size={24} className="mx-auto text-muted-foreground mb-2" />
            {selectedFile ? (
              <div>
                <p className="font-medium text-sm text-foreground">{selectedFile.name}</p>
                <p className="text-xs text-muted-foreground">{formatBytes(selectedFile.size)}</p>
              </div>
            ) : (
              <div>
                <p className="text-sm font-medium text-foreground">Click to select a file</p>
                <p className="text-xs text-muted-foreground">PDF, Word, Excel, text, JPG or PNG, up to 50 MB</p>
              </div>
            )}
            <input ref={fileRef} type="file" className="hidden" onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) {
                const refusal = refusalFor(file, "document");
                setUploadError(refusal && `${file.name}: ${refusal}`);
                if (refusal) return;
                setSelectedFile(file);
                if (!uploadForm.title) setUploadForm((f) => ({ ...f, title: file.name.replace(/\.[^.]+$/, "") }));
              }
            }} />
          </div>

          <Input label="Document title" required value={uploadForm.title} onChange={(e) => setUploadForm({ ...uploadForm, title: e.target.value })} placeholder="e.g. Risk Management Policy 2025" />

          <Select
            label="Category"
            value={uploadForm.category}
            onChange={(e) => setUploadForm({ ...uploadForm, category: e.target.value })}
            options={CATEGORIES.map((c) => ({ value: c, label: c }))}
          />

          <Select
            label="Folder"
            value={uploadForm.folderId || folderId || ""}
            onChange={(e) => setUploadForm({ ...uploadForm, folderId: e.target.value })}
            options={[
              { value: "", label: "No folder" },
              ...folders.map((f) => ({ value: f.id, label: f.name })),
            ]}
          />

          {uploading && <ProgressBar value={uploadPercent} label={selectedFile?.name ?? "Uploading"} />}
          {uploadError && (
            <p className="type-small" style={{ color: "var(--color-error)" }} role="alert">{uploadError}</p>
          )}
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" className="rounded" checked={uploadForm.isPrivate} onChange={(e) => setUploadForm({ ...uploadForm, isPrivate: e.target.checked })} />
            <div>
              <span className="text-sm font-medium">Private (officers only)</span>
              <p className="text-xs text-muted-foreground">Only officers and admins can view this document</p>
            </div>
          </label>
        </div>
      </Modal>

      <Modal
        open={folderOpen}
        onClose={() => setFolderOpen(false)}
        title="New folder"
        footer={
          <>
            <Button variant="secondary" onClick={() => setFolderOpen(false)}>Cancel</Button>
            <Button onClick={createFolder} disabled={!newFolderName.trim()}>Create</Button>
          </>
        }
      >
        <Input label="Folder name" value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} placeholder="Risk & compliance" />
      </Modal>

      {versionDoc && orgId && userId && (
        <DocumentVersionHistory
          doc={versionDoc}
          orgId={orgId}
          canManage={canManageDocs}
          open={Boolean(versionDoc)}
          onClose={() => setVersionDoc(null)}
          onUpdated={() => { if (orgId) load(orgId); setVersionDoc(null); }}
        />
      )}
    </div>
  );
}
