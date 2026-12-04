import { APPLE_ISSUER, APPLE_JWKS_URL } from "@platform/contracts";

/**
 * Sign in with Apple identity-token verification (packages/shared appleAuth.ts).
 * This is a security boundary: every check fails closed. Never log the token;
 * callers log only the short `reason` code.
 */

export type AppleVerifyResult =
  | { ok: true; sub: string }
  | { ok: false; error: "invalid_token" | "apple_unavailable"; reason: string };

/** Clock leeway for `exp` and `iat`, in seconds. */
export const APPLE_CLOCK_LEEWAY_SECONDS = 60;
const JWKS_TTL_MS = 60 * 60 * 1000;
const JWKS_MIN_REFETCH_MS = 60 * 1000;

type RsaJwk = { kty: "RSA"; kid: string; n: string; e: string; alg?: string; use?: string };

/** Parsed Apple keys, kept in module memory. Only plain data, never request-bound objects. */
let jwksCache: { keys: Map<string, RsaJwk>; fetchedAt: number } | null = null;
let lastFetchAt = 0;

/** Tests only: forget cached Apple keys. */
export function resetAppleJwksCache(): void {
  jwksCache = null;
  lastFetchAt = 0;
}

/** Comma-separated bundle ids from APPLE_AUDIENCES; empty when not configured. */
export function parseAudiences(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

class Unavailable extends Error {}

async function fetchJwks(): Promise<Map<string, RsaJwk>> {
  lastFetchAt = Date.now();
  let res: Response;
  try {
    res = await fetch(APPLE_JWKS_URL, { headers: { Accept: "application/json" } });
  } catch {
    throw new Unavailable("jwks_fetch_failed");
  }
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new Unavailable("jwks_status");
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Unavailable("jwks_json");
  }
  const list = (body as { keys?: unknown })?.keys;
  if (!Array.isArray(list)) throw new Unavailable("jwks_shape");
  const keys = new Map<string, RsaJwk>();
  for (const k of list as Record<string, unknown>[]) {
    if (!k || typeof k !== "object") continue;
    if (k.kty !== "RSA" || typeof k.kid !== "string" || typeof k.n !== "string" || typeof k.e !== "string") continue;
    if (k.alg !== undefined && k.alg !== "RS256") continue;
    if (k.use !== undefined && k.use !== "sig") continue;
    keys.set(k.kid, { kty: "RSA", kid: k.kid, n: k.n, e: k.e });
  }
  jwksCache = { keys, fetchedAt: Date.now() };
  return keys;
}

/** The JWK for `kid`, refetching when the cache is stale or (at most once a minute) when the kid is unknown. */
async function keyFor(kid: string): Promise<RsaJwk | undefined> {
  const now = Date.now();
  let keys = jwksCache && now - jwksCache.fetchedAt < JWKS_TTL_MS ? jwksCache.keys : await fetchJwks();
  if (!keys.has(kid) && Date.now() - lastFetchAt >= JWKS_MIN_REFETCH_MS) keys = await fetchJwks();
  return keys.get(kid);
}

const B64URL = /^[A-Za-z0-9_-]*$/;

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> | null {
  if (!B64URL.test(s) || s.length % 4 === 1) return null;
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  try {
    const bin = atob(b64);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function decodeJsonPart(s: string): Record<string, unknown> | null {
  const bytes = b64urlToBytes(s);
  if (!bytes) return null;
  try {
    const v: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Verify an Apple identity token: RS256 signature against Apple's JWKS, then
 * iss, aud (one of `audiences`), exp/iat with leeway, and a non-empty sub.
 * `audiences` must be non-empty (the caller answers not_configured otherwise).
 */
export async function verifyAppleIdentityToken(token: string, audiences: string[]): Promise<AppleVerifyResult> {
  const bad = (reason: string): AppleVerifyResult => ({ ok: false, error: "invalid_token", reason });
  if (audiences.length === 0) return bad("no_audience");

  const parts = token.split(".");
  if (parts.length !== 3) return bad("shape");
  const [h, p, s] = parts as [string, string, string];
  if (!h || !p || !s) return bad("shape");

  const header = decodeJsonPart(h);
  if (!header) return bad("header");
  if (header.alg !== "RS256") return bad("alg");
  if (typeof header.kid !== "string" || !header.kid) return bad("kid");
  if (header.crit !== undefined) return bad("crit");

  const payload = decodeJsonPart(p);
  if (!payload) return bad("payload");
  const sig = b64urlToBytes(s);
  if (!sig || sig.length === 0) return bad("signature_encoding");

  let jwk: RsaJwk | undefined;
  try {
    jwk = await keyFor(header.kid);
  } catch (e) {
    if (e instanceof Unavailable) return { ok: false, error: "apple_unavailable", reason: e.message };
    throw e;
  }
  if (!jwk) return bad("unknown_kid");

  let valid = false;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, new TextEncoder().encode(`${h}.${p}`));
  } catch {
    return bad("signature_error");
  }
  if (!valid) return bad("signature");

  // Claims are checked only after the signature, so nothing above trusts them.
  if (payload.iss !== APPLE_ISSUER) return bad("iss");
  const aud = payload.aud;
  const auds = typeof aud === "string" ? [aud] : Array.isArray(aud) ? aud.filter((a): a is string => typeof a === "string") : [];
  if (!auds.some((a) => audiences.includes(a))) return bad("aud");
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || !Number.isFinite(payload.exp) || payload.exp + APPLE_CLOCK_LEEWAY_SECONDS <= now) {
    return bad("exp");
  }
  if (typeof payload.iat !== "number" || !Number.isFinite(payload.iat) || payload.iat - APPLE_CLOCK_LEEWAY_SECONDS > now) {
    return bad("iat");
  }
  if (typeof payload.sub !== "string" || payload.sub.length === 0) return bad("sub");
  return { ok: true, sub: payload.sub };
}
