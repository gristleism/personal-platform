import { HTTPException } from "hono/http-exception";
import type { z } from "zod";

export const nowIso = () => new Date().toISOString();

/** Parse with zod, turning failures into a 400 with the issues listed. */
export function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new HTTPException(400, {
      res: Response.json(
        { error: "invalid_request", issues: r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
        { status: 400 },
      ),
    });
  }
  return r.data;
}

export async function readJson(req: { json(): Promise<unknown> }): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new HTTPException(400, { res: Response.json({ error: "invalid_json" }, { status: 400 }) });
  }
}

export async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time string comparison: compares fixed-length digests so neither
 * content nor length leaks through timing. */
export async function timingSafeEqualStr(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  // Workers-only extension. Cast because Node's webcrypto typings (pulled in
  // by vitest) shadow the workerd SubtleCrypto declaration in tests.
  const subtle = crypto.subtle as unknown as { timingSafeEqual(a: ArrayBuffer, b: ArrayBuffer): boolean };
  return subtle.timingSafeEqual(da, db);
}

export function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function encodeCursor(obj: unknown): string {
  return base64url(new TextEncoder().encode(JSON.stringify(obj)));
}

export function decodeCursor<T>(cursor: string): T {
  try {
    const b64 = cursor.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))) as T;
  } catch {
    throw new HTTPException(400, { res: Response.json({ error: "invalid_cursor" }, { status: 400 }) });
  }
}

/** Normalise a client timestamp to ISO UTC; fall back to now when absent/invalid. */
export function normaliseIso(at: string | undefined): string {
  if (!at) return nowIso();
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? nowIso() : d.toISOString();
}
