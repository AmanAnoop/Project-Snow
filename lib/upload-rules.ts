/**
 * What may be uploaded where, for the screen and the server alike. The storage
 * has its own limits (migration 003); these are never looser.
 */
const MB = 1024 * 1024;

const JPG_PNG = { "image/jpeg": ["jpg", "jpeg"], "image/png": ["png"] };

export const UPLOAD_RULES = {
  photo: { maxBytes: 10 * MB, only: "JPG, PNG, WebP or GIF only", types: { ...JPG_PNG, "image/webp": ["webp"], "image/gif": ["gif"] } },
  document: {
    maxBytes: 50 * MB,
    only: "PDF, Word, Excel, text, JPG or PNG only",
    types: {
      ...JPG_PNG,
      "application/pdf": ["pdf"],
      "application/msword": ["doc"],
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
      "application/vnd.ms-excel": ["xls"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
      "text/plain": ["txt"],
    },
  },
  brandFile: { maxBytes: 15 * MB, only: "PDF, JPG or PNG only", types: { ...JPG_PNG, "application/pdf": ["pdf"] } },
} satisfies Record<string, { maxBytes: number; only: string; types: Record<string, string[]> }>;

export type UploadKind = keyof typeof UPLOAD_RULES;

/** The file's type. Some computers leave it out, and then its ending decides. Null when it isn't one of these. */
export function uploadType(file: { type: string; name?: string }, kind: UploadKind): string | null {
  const types: Record<string, string[]> = UPLOAD_RULES[kind].types;
  if (file.type) return file.type in types ? file.type : null;
  const ending = file.name?.toLowerCase().split(".").at(-1) ?? "";
  return Object.keys(types).find((type) => types[type].includes(ending)) ?? null;
}

/** Why this file can't be used, in a few words. Null when it can. */
export function refusalFor(file: { type: string; name?: string; size: number }, kind: UploadKind): string | null {
  const rule = UPLOAD_RULES[kind];
  if (file.size === 0) return "This file is empty";
  if (!uploadType(file, kind)) return rule.only;
  return file.size > rule.maxBytes ? `Over ${rule.maxBytes / MB} MB` : null;
}
