import { getToken } from "../auth/tokenStore";

/**
 * Base HTTP layer for an app's API client: the base url (`EXPO_PUBLIC_API_URL`),
 * fixture mode (`EXPO_PUBLIC_USE_FIXTURES=1` or no url), the bearer token,
 * `ApiError`, a request timeout, and the one handler every 401 on an
 * authenticated request goes to (the session signs out). The app's own
 * endpoints live in the app's client, built on `createHttp`.
 */

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | undefined;

/** Registers the one function called when an authenticated request gets a 401 (the session signs out). */
export function setUnauthorizedHandler(fn: UnauthorizedHandler | undefined): void {
  unauthorizedHandler = fn;
}

/** For callers that send authenticated requests themselves (events, telemetry): report a 401. Never throws. */
export function notifyUnauthorized(): void {
  try {
    unauthorizedHandler?.();
  } catch {
    /* a failing handler must not break the request path */
  }
}

/** The configured API base url without a trailing slash ("" when none). */
export function resolveBaseUrl(baseUrl?: string): string {
  return (baseUrl ?? process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/$/, "");
}

/** `EXPO_PUBLIC_USE_FIXTURES=1`: the build runs on bundled data and never talks to an API. */
export const fixturesForced = (): boolean => process.env.EXPO_PUBLIC_USE_FIXTURES === "1";

/** Fixture mode: forced, or no API url (the default for an `ApiClient` and the session). */
export function isFixtureMode(baseUrl?: string): boolean {
  return fixturesForced() || resolveBaseUrl(baseUrl) === "";
}

/**
 * Unauthenticated JSON POST (device pairing, Apple sign-in). Resolves with the
 * status and parsed body (null when the body is not JSON); rejects with an
 * `ApiError` without a status when the request could not be made (offline, no
 * base url).
 */
export async function postJson(
  path: string,
  body: unknown,
  opts: { baseUrl?: string; fetchImpl?: typeof fetch } = {},
): Promise<{ status: number; json: unknown }> {
  const base = resolveBaseUrl(opts.baseUrl);
  if (!base) throw new ApiError("No API url configured");
  const doFetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  let res: Response;
  try {
    res = await doFetch(`${base}${path}`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new ApiError(`POST ${path} failed: ${e instanceof Error ? e.message : "network error"}`);
  }
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

export const REQUEST_TIMEOUT_MS = 15_000;

/** fetch with an abort after `ms`; the rejection is an ApiError without a status (like being offline). */
export async function fetchWithTimeout(doFetch: typeof fetch, url: string, init: RequestInit, ms = REQUEST_TIMEOUT_MS): Promise<Response> {
  const ctl = typeof AbortController === "function" ? new AbortController() : undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctl?.abort();
      reject(new ApiError(`Request timed out after ${Math.round(ms / 1000)} s`));
    }, ms);
  });
  try {
    return await Promise.race([doFetch(url, { ...init, ...(ctl ? { signal: ctl.signal } : {}) }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export type HttpOptions = {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  /** Abort a request after this long (default 15 s). */
  timeoutMs?: number;
};

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH";
export type RawResponse = { status: number; json: unknown; etag: string | null };
/** Any answer's status, body and ETag; rejects only when no answer came. */
export type RawRequest = (method: HttpMethod, path: string, opts?: { body?: unknown; headers?: Record<string, string> }) => Promise<RawResponse>;

export type Http = {
  /** The resolved base url ("" when none). */
  baseUrl: string;
  /**
   * Authenticated JSON request. Rejects with an `ApiError` (with the status
   * for an HTTP error, without one when no answer came); a 401 with a token
   * also calls `notifyUnauthorized()`.
   */
  request(path: string, send?: { method: "PUT" | "POST"; body: unknown }): Promise<unknown>;
  raw: RawRequest;
};

export function createHttp(opts: HttpOptions = {}): Http {
  const baseUrl = resolveBaseUrl(opts.baseUrl);
  const doFetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const tokenFn = opts.getToken ?? getToken;

  async function request(path: string, send?: { method: "PUT" | "POST"; body: unknown }): Promise<unknown> {
    const method = send?.method ?? "GET";
    const token = await tokenFn();
    let res: Response;
    try {
      res = await fetchWithTimeout(
        doFetch,
        `${baseUrl}${path}`,
        {
          method,
          headers: { accept: "application/json", ...(send ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
          ...(send ? { body: JSON.stringify(send.body) } : {}),
        },
        opts.timeoutMs,
      );
    } catch (e) {
      throw e instanceof ApiError ? e : new ApiError(`${method} ${path} failed: ${e instanceof Error ? e.message : "network error"}`);
    }
    if (res.status === 401 && token) notifyUnauthorized();
    if (!res.ok) throw new ApiError(`${method} ${path} failed: ${res.status}`, res.status);
    return res.json();
  }

  const raw: RawRequest = async (method, path, o = {}) => {
    const token = await tokenFn();
    const res = await fetchWithTimeout(
      doFetch,
      `${baseUrl}${path}`,
      {
        method,
        headers: {
          accept: "application/json",
          ...(o.body !== undefined ? { "content-type": "application/json" } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...o.headers,
        },
        ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
      },
      opts.timeoutMs,
    );
    if (res.status === 401 && token) notifyUnauthorized();
    const json = res.status === 304 ? null : await res.json().catch(() => null);
    return { status: res.status, json, etag: res.headers?.get?.("etag") ?? null };
  };

  return { baseUrl, request, raw };
}
