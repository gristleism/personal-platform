import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import {
  DEFAULT_FILE_CONTENT_TYPES,
  DEFAULT_FILE_MAX_BYTES,
  FILE_NAME_MAX,
  FileId,
  type StoredFile,
} from "@platform/contracts";
import type { PlatformBindings, PlatformEnv } from "./env";
import { base64url, nowIso } from "./lib";

/**
 * Private files in the app's R2 bucket (contract `files.ts` in
 * `@platform/contracts`). The bucket is never public: files are read through
 * these routes with the app's own tokens (and, for a job's files, by the worker
 * holding that job: `createJobRoutes({files})`).
 */

export interface FileStoreOptions<B extends PlatformBindings = PlatformBindings> {
  /** The R2 bucket binding, e.g. `(env) => env.FILES`. No bucket bound: every route answers 503 `files_unavailable`. */
  bucket: (env: B) => R2Bucket | undefined;
  /** Key prefix in the bucket. Default `files/`. */
  prefix?: string;
  /** Largest upload in bytes (413 `payload_too_large`). Default 20 MB. Raise the app's body limit for the route to match. */
  maxBytes?: number;
  /** Accepted types (415 `unsupported_type`). Default PDF, JPEG, PNG, HEIC, WebP. */
  contentTypes?: readonly string[];
}

export const FILE_CACHE_CONTROL = "private, max-age=31536000, immutable";
const DEFAULT_PREFIX = "files/";

const jsonError = (status: 400 | 404 | 411 | 413 | 415 | 503, body: Record<string, unknown>) =>
  new HTTPException(status, { res: Response.json(body, { status }) });

export function newFileId(): string {
  return `file_${base64url(crypto.getRandomValues(new Uint8Array(16)))}`;
}

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const ascii = (s: string) => [...s].map((ch) => ch.charCodeAt(0));

/** Whether the first bytes look like `contentType`. Types it does not know pass. */
export function sniffMatches(contentType: string, head: Uint8Array): boolean {
  switch (contentType) {
    case "application/pdf":
      return startsWith(head, ascii("%PDF-"));
    case "image/jpeg":
      return startsWith(head, [0xff, 0xd8, 0xff]);
    case "image/png":
      return startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/webp":
      return startsWith(head, ascii("RIFF")) && startsWith(head, ascii("WEBP"), 8);
    case "image/heic":
    case "image/heif":
      return startsWith(head, ascii("ftyp"), 4) && ["heic", "heix", "hevc", "heim", "heis", "mif1", "msf1"].some((b) => startsWith(head, ascii(b), 8));
    default:
      return true;
  }
}

const baseType = (header: string | undefined) => (header ?? "").split(";")[0]!.trim().toLowerCase();

function storedFrom(obj: R2Object, id: string): StoredFile {
  return {
    id,
    contentType: obj.httpMetadata?.contentType ?? "application/octet-stream",
    size: obj.size,
    name: obj.customMetadata?.name ?? null,
    createdAt: obj.customMetadata?.createdAt ?? obj.uploaded.toISOString(),
  };
}

export interface PutFileInput {
  bytes: ArrayBuffer | Uint8Array;
  contentType: string;
  name?: string | null;
}

/** Stores bytes as a new file (no checks: the routes check type, size and bytes). */
export async function putFile(bucket: R2Bucket, input: PutFileInput, prefix = DEFAULT_PREFIX): Promise<StoredFile> {
  const id = newFileId();
  const createdAt = nowIso();
  const name = input.name ? input.name.slice(0, FILE_NAME_MAX) : null;
  const obj = await bucket.put(`${prefix}${id}`, input.bytes, {
    httpMetadata: { contentType: input.contentType },
    customMetadata: { createdAt, ...(name ? { name } : {}) },
  });
  return storedFrom(obj as R2Object, id);
}

/** The file's metadata, or null. */
export async function getFileInfo(bucket: R2Bucket, id: string, prefix = DEFAULT_PREFIX): Promise<StoredFile | null> {
  if (!FileId.safeParse(id).success) return null;
  const obj = await bucket.head(`${prefix}${id}`);
  return obj ? storedFrom(obj, id) : null;
}

/** Deletes files (missing ones are ignored). */
export async function deleteFiles(bucket: R2Bucket, ids: readonly string[], prefix = DEFAULT_PREFIX): Promise<void> {
  const keys = ids.filter((id) => FileId.safeParse(id).success).map((id) => `${prefix}${id}`);
  for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
}

/** A response streaming the file, or a 404 `not_found` HTTPException. Honours If-None-Match. */
export async function fileResponse(bucket: R2Bucket, id: string, ifNoneMatch: string | undefined, prefix = DEFAULT_PREFIX): Promise<Response> {
  if (!FileId.safeParse(id).success) throw jsonError(404, { error: "not_found" });
  const obj = await bucket.get(`${prefix}${id}`);
  if (!obj) throw jsonError(404, { error: "not_found" });
  const headers = new Headers({
    "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream",
    "Cache-Control": FILE_CACHE_CONTROL,
    ETag: obj.httpEtag,
    "X-Content-Type-Options": "nosniff",
  });
  if (ifNoneMatch && ifNoneMatch.split(",").some((t) => t.trim().replace(/^W\//, "") === obj.httpEtag.replace(/^W\//, ""))) {
    return new Response(null, { status: 304, headers });
  }
  headers.set("Content-Length", String(obj.size));
  return new Response(obj.body, { status: 200, headers });
}

/**
 * `POST /` (raw body, `Content-Type` one of `contentTypes`, `Content-Length`
 * required, optional `?name=`; 201 `StoredFile`), `GET /:id` (the bytes,
 * `Cache-Control: private, max-age=31536000, immutable`, ETag, 304), `GET
 * /:id/info` (`StoredFile`), `DELETE /:id` (204, also when missing). Mount at
 * `/v1/files` after `requireAuth`. Who may call it is the app's choice
 * (worker and widget tokens are already kept out by their restrictions).
 */
export function createFileRoutes<B extends PlatformBindings = PlatformBindings>(options: FileStoreOptions<B>) {
  const prefix = options.prefix ?? DEFAULT_PREFIX;
  const maxBytes = options.maxBytes ?? DEFAULT_FILE_MAX_BYTES;
  const types = new Set((options.contentTypes ?? DEFAULT_FILE_CONTENT_TYPES).map((t) => t.toLowerCase()));
  const bucketOf = (env: B) => {
    const b = options.bucket(env);
    if (!b) throw jsonError(503, { error: "files_unavailable" });
    return b;
  };

  return new Hono<PlatformEnv<string, B>>()
    .post("/", async (c) => {
      const bucket = bucketOf(c.env);
      const contentType = baseType(c.req.header("content-type"));
      if (!types.has(contentType)) throw jsonError(415, { error: "unsupported_type", accepted: [...types] });
      const lengthHeader = c.req.header("content-length");
      if (lengthHeader === undefined) throw jsonError(411, { error: "length_required" });
      const length = Number(lengthHeader);
      if (!Number.isFinite(length) || length > maxBytes) throw jsonError(413, { error: "payload_too_large", maxBytes });
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      if (bytes.byteLength === 0) throw jsonError(400, { error: "empty_file" });
      if (bytes.byteLength > maxBytes) throw jsonError(413, { error: "payload_too_large", maxBytes });
      if (!sniffMatches(contentType, bytes.subarray(0, 16))) throw jsonError(415, { error: "content_mismatch", contentType });
      const name = c.req.query("name")?.trim() || null;
      return c.json(await putFile(bucket, { bytes, contentType, name }, prefix), 201);
    })
    .get("/:id/info", async (c) => {
      const info = await getFileInfo(bucketOf(c.env), c.req.param("id"), prefix);
      if (!info) throw jsonError(404, { error: "not_found" });
      return c.json(info);
    })
    .get("/:id", async (c) => fileResponse(bucketOf(c.env), c.req.param("id"), c.req.header("if-none-match"), prefix))
    .delete("/:id", async (c) => {
      await deleteFiles(bucketOf(c.env), [c.req.param("id")], prefix);
      return c.body(null, 204);
    });
}
