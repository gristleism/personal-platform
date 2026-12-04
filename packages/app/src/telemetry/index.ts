import type { TelemetryEvent } from "@platform/contracts";
import { getToken } from "../auth/tokenStore";
import { fixturesForced, notifyUnauthorized } from "../http/client";

/**
 * Lightweight telemetry. Every event is kept in an in-memory array that is
 * exposed on web as `window[<name>]` (default `__APP_TELEMETRY__`, set with
 * `exposeTelemetryAs`; for Playwright / agents), and
 * batched to `POST /v1/telemetry` when an API URL and token exist.
 */

const MAX_BUFFER = 2000;
const FLUSH_SIZE = 25;
const FLUSH_INTERVAL_MS = 5000;
const MAX_BACKOFF_MS = 10 * 60_000;

export type TelemetryConfig = {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  flushSize?: number;
  /** Set false in tests to avoid timers. */
  autoFlush?: boolean;
  /** Timers, injectable for tests. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
};

const now = (): number =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

/** Time at which this module (and so, roughly, app JS) started executing. */
export const jsStartMs = now();

const events: TelemetryEvent[] = [];
let pending: TelemetryEvent[] = [];
let config: TelemetryConfig = {};
let timer: unknown;
let failures = 0;
let pausedToken: string | undefined;

let globalName = "__APP_TELEMETRY__";

function expose(): void {
  const g = globalThis as unknown as { window?: Record<string, unknown> };
  if (g.window) g.window[globalName] = events;
}
expose();

/** Exposes the event buffer on web as `window[name]` instead (the previous name is removed). */
export function exposeTelemetryAs(name: string): void {
  const g = globalThis as unknown as { window?: Record<string, unknown> };
  if (g.window && name !== globalName) delete g.window[globalName];
  globalName = name;
  expose();
}

export function configureTelemetry(next: TelemetryConfig): void {
  config = { ...config, ...next };
}

function baseUrl(): string | undefined {
  return config.baseUrl ?? process.env.EXPO_PUBLIC_API_URL ?? undefined;
}

export function mark(
  name: string,
  value: number,
  tags?: Record<string, string>,
): TelemetryEvent {
  const ev: TelemetryEvent = {
    name,
    value,
    ...(tags ? { tags } : {}),
    at: new Date().toISOString(),
  };
  events.push(ev);
  if (events.length > MAX_BUFFER) events.splice(0, events.length - MAX_BUFFER);
  pending.push(ev);
  if (pending.length >= (config.flushSize ?? FLUSH_SIZE)) void flush();
  else ensureTimer();
  return ev;
}

function cancelTimer(): void {
  if (timer !== undefined) (config.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>)))(timer);
  timer = undefined;
}

/** One timer while events are pending; the delay doubles per failed flush, up to 10 minutes. */
function ensureTimer(): void {
  if (timer !== undefined || config.autoFlush === false || pending.length === 0) return;
  if (!baseUrl() || fixturesForced()) return;
  const delay = Math.min(FLUSH_INTERVAL_MS * 2 ** failures, MAX_BACKOFF_MS);
  timer = (config.setTimer ?? ((fn, ms) => setTimeout(fn, ms)))(() => {
    timer = undefined;
    void flush();
  }, delay);
}

/** Events recorded so far (copy). */
export function getEvents(): TelemetryEvent[] {
  return events.slice();
}

export function getPendingCount(): number {
  return pending.length;
}

/**
 * Send pending events. Returns number sent (0 if skipped or failed). Network
 * errors, 5xx and 429 keep the batch for a later try; a 401 pauses until the
 * token changes; any other 4xx drops the batch (it would never be accepted).
 */
export async function flush(): Promise<number> {
  const url = baseUrl();
  if (!url || fixturesForced() || pending.length === 0) return 0;
  const token = await (config.getToken ?? getToken)();
  if (!token) return 0;
  if (pausedToken !== undefined) {
    if (token === pausedToken) return 0;
    pausedToken = undefined;
  }
  cancelTimer();
  const batch = pending;
  pending = [];
  let sent = 0;
  let keep = false;
  try {
    const res = await (config.fetchImpl ?? fetch)(`${url.replace(/\/$/, "")}/v1/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ events: batch }),
    });
    if (res.status === 401) {
      notifyUnauthorized();
      pausedToken = token;
      keep = true;
    } else if (res.ok) {
      sent = batch.length;
      failures = 0;
    } else if (res.status === 429 || res.status >= 500 || res.status < 400) {
      keep = true;
      failures += 1;
    } // other 4xx: dropped
  } catch {
    keep = true;
    failures += 1;
  }
  if (keep) pending = batch.concat(pending).slice(-MAX_BUFFER);
  if (pausedToken === undefined) ensureTimer();
  return sent;
}

/** Test helper. */
export function _resetTelemetry(): void {
  events.length = 0;
  pending = [];
  config = {};
  cancelTimer();
  failures = 0;
  pausedToken = undefined;
  expose();
}

export { now as nowMs };
