import { z } from "zod";

/**
 * Private files (`/v1/files`): an app's own uploads (a lab report PDF, a
 * progress photo) kept in its R2 bucket, read back only with the app's tokens.
 * A file is immutable: a change is a new upload. App tables keep the file id.
 * A job may name files in `input.files`; its worker reads them from
 * `GET /v1/worker/jobs/:id/files/:fileId` while it holds the job.
 */

/** `file_` + 22 url-safe characters. */
export const FileId = z.string().regex(/^file_[A-Za-z0-9_-]{22}$/, "a file id");
export type FileId = z.infer<typeof FileId>;

/** Types accepted unless the app passes its own list. Each is checked against the file's first bytes. */
export const DEFAULT_FILE_CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic", "image/webp"] as const;
/** Largest upload unless the app passes its own: 20 MB. */
export const DEFAULT_FILE_MAX_BYTES = 20 * 1024 * 1024;
export const FILE_NAME_MAX = 200;

export const StoredFile = z.object({
  id: FileId,
  contentType: z.string(),
  size: z.number().int().nonnegative(),
  /** The name it was uploaded with (`?name=`), or null. */
  name: z.string().max(FILE_NAME_MAX).nullable(),
  createdAt: z.string(),
});
export type StoredFile = z.infer<typeof StoredFile>;

/** The convention for a job's files: `input.files` lists the ids its worker may read. */
export const JobFilesInput = z.object({ files: z.array(FileId).max(50) });
