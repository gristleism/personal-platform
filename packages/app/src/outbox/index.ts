import { getToken } from "../auth/tokenStore";
import { isFixtureMode, notifyUnauthorized, resolveBaseUrl } from "../http/client";
import { onForeground } from "../lifecycle";
import { mark } from "../telemetry";
import { keyStorage, type KeyStorage } from "@platform/ui/storage";

/**
 * An offline-safe send queue: records an app produces while it may be offline (learner events, check-offs,
 * analytics) are queued, persisted (localStorage on web, a file on native) so they survive restarts, and
 * posted in batches to one endpoint. Every record has an `id`; the server dedupes on it, so resending
 * after an unclear failure is safe. Moved from Marginalia's learner events.
 *
 * Flushing: `start()` (once signed in) restores the saved queue and flushes, then again on every return
 * to the foreground; `enqueue` flushes at `flushSize` records, else arms one timer (`intervalMs`) while
 * the queue is not empty. A failed flush (network, 5xx, 429, other 4xx) retries after intervalMs,
 * 2x, 4x ... capped at `maxBackoffMs` (a Retry-After header on 429/503 is honoured). A 401 calls
 * `notifyUnauthorized()` (signs out) and pauses sending until the token changes. A 400/413 splits the
 * batch down to single records so only the ones the server cannot take are dropped. Drops are reported
 * as the telemetry metric `<name>_dropped` with `reason` bad_request | overflow | rejected. Nothing is
 * sent in fixture mode.
 */

export type OutboxRecord = { id: string };

export type OutboxDropReason = "bad_request" | "overflow" | "rejected";

export type OutboxOptions<T extends OutboxRecord> = {
  /** Names the queue: storage key `<name>_queue` (unless `storageKey`), metric `<name>_dropped`. */
  name: string;
  /** Endpoint path, e.g. "/v1/events". */
  path: string;
  /** Request body for a batch. Default `{ [bodyKey]: batch }`. */
  toBody?: (batch: T[]) => unknown;
  /** Key of the default body. Default "events". */
  bodyKey?: string;
  /** Records restored from storage are checked with this (e.g. a zod `safeParse`); null drops one. Default: kept. */
  revive?: (raw: unknown) => T | null;
  /** Reads a 2xx response: how many records the server rejected (counted as dropped). Default 0. */
  rejectedCount?: (json: unknown, batch: T[]) => number;
  storageKey?: string;
  /** Default 5000; the oldest go first. */
  maxQueue?: number;
  /** Records per request (the server's maximum). Default 500. */
  batchSize?: number;
  /** Flush as soon as this many are queued. Default 20. */
  flushSize?: number;
  /** Delay of the flush timer, and the first retry. Default 10 000 ms. */
  intervalMs?: number;
  /** Default 10 minutes. */
  maxBackoffMs?: number;
  /** Injected in tests. */
  baseUrl?: string;
  useFixtures?: boolean;
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  storage?: KeyStorage;
  /** false: no timers (tests). */
  autoFlush?: boolean;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  onForeground?: (cb: () => void) => () => void;
  /** Reports drops. Default: telemetry `mark`. */
  onDropped?: (count: number, reason: OutboxDropReason) => void;
};

export type Outbox<T extends OutboxRecord> = {
  /** Queues a record (persisted), flushing at `flushSize`. */
  enqueue(record: T): void;
  /** Sends the queue, oldest first, in batches; one flush at a time. Resolves the number sent. */
  flush(): Promise<number>;
  /** Restores, flushes, and flushes on every return to the foreground. Idempotent; nothing in fixture mode. */
  start(): Promise<number>;
  /** Stops the foreground subscription and the timer. */
  stop(): void;
  /** The unsent records. */
  pending(): T[];
  /** Changes options later (e.g. tests); applies to the next call. */
  configure(next: Partial<OutboxOptions<T>>): void;
  /** Tests: empty queue, fresh state, options back to the original ones. */
  reset(): void;
};

type Outcome = { ok: true } | { ok: false; retryAfterMs?: number; unauthorized?: boolean };
type Tally = { sent: number; badRequest: number; rejected: number };

export function createOutbox<T extends OutboxRecord>(initial: OutboxOptions<T>): Outbox<T> {
  let o: OutboxOptions<T> = { ...initial };
  let queue: T[] = [];
  let timer: unknown;
  let failures = 0;
  let pausedToken: string | undefined;
  let started = false;
  let unsubscribeForeground: (() => void) | undefined;
  let restored: Promise<void> | undefined;
  let flushing: Promise<number> | undefined;
  let storage: KeyStorage | undefined;

  const maxQueue = () => o.maxQueue ?? 5000;
  const interval = () => o.intervalMs ?? 10_000;
  const maxBackoff = () => o.maxBackoffMs ?? 10 * 60_000;
  const store = (): KeyStorage => (storage ??= o.storage ?? keyStorage(o.storageKey ?? `${o.name}_queue`));
  const offlineOnly = () => o.useFixtures ?? isFixtureMode(o.baseUrl);

  const dropped = (n: number, reason: OutboxDropReason) => {
    if (n <= 0) return;
    if (o.onDropped) o.onDropped(n, reason);
    else mark(`${o.name}_dropped`, n, { reason });
  };

  function restore(): Promise<void> {
    return (restored ??= (async () => {
      const raw = await store().load();
      if (!raw) return;
      try {
        const saved = (JSON.parse(raw) as unknown[]).flatMap((e) => {
          const r = o.revive ? o.revive(e) : (e as T);
          return r && typeof r.id === "string" ? [r] : [];
        });
        const have = new Set(queue.map((e) => e.id));
        const merged = saved.filter((e) => !have.has(e.id)).concat(queue);
        if (merged.length > maxQueue()) dropped(merged.length - maxQueue(), "overflow");
        queue = merged.slice(-maxQueue());
      } catch {
        /* corrupt: start fresh */
      }
    })());
  }

  function persist(): void {
    void restore().then(() => store().save(JSON.stringify(queue)));
  }

  const setTimer = (fn: () => void, ms: number): unknown => (o.setTimer ?? ((f, m) => setTimeout(f, m)))(fn, ms);
  const clearTimer = (t: unknown): void => (o.clearTimer ?? ((x) => clearTimeout(x as ReturnType<typeof setTimeout>)))(t);

  function cancelTimer(): void {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  }

  function ensureTimer(delayMs: number = interval()): void {
    if (timer !== undefined || o.autoFlush === false || offlineOnly() || queue.length === 0) return;
    timer = setTimer(() => {
      timer = undefined;
      void flush().catch(() => undefined);
    }, delayMs);
  }

  const backoffMs = (n: number): number => Math.min(interval() * 2 ** (n - 1), maxBackoff());

  function retryAfterMs(res: Response): number | undefined {
    const raw = res.headers?.get?.("retry-after");
    if (!raw) return undefined;
    const secs = Number(raw);
    const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(raw) - Date.now();
    return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), maxBackoff()) : undefined;
  }

  function remove(batch: T[]): void {
    const done = new Set(batch.map((e) => e.id));
    queue = queue.filter((e) => !done.has(e.id));
    persist();
  }

  async function post(batch: T[], url: string, token: string, tally: Tally): Promise<Outcome> {
    let res: Response;
    try {
      res = await (o.fetchImpl ?? fetch)(`${url.replace(/\/$/, "")}${o.path}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify(o.toBody ? o.toBody(batch) : { [o.bodyKey ?? "events"]: batch }),
      });
    } catch {
      return { ok: false }; // offline
    }
    if (res.status === 401) {
      notifyUnauthorized();
      return { ok: false, unauthorized: true };
    }
    if (res.status === 400 || res.status === 413) {
      if (batch.length === 1) {
        tally.badRequest += 1;
        remove(batch);
        return { ok: true };
      }
      const mid = Math.ceil(batch.length / 2);
      for (const half of [batch.slice(0, mid), batch.slice(mid)]) {
        const r = await post(half, url, token, tally);
        if (!r.ok) return r;
      }
      return { ok: true };
    }
    if (!res.ok) {
      return { ok: false, ...(res.status === 429 || res.status === 503 ? { retryAfterMs: retryAfterMs(res) } : {}) };
    }
    if (o.rejectedCount) {
      const n = o.rejectedCount(await res.json().catch(() => null), batch);
      if (n > 0) tally.rejected += n;
    }
    tally.sent += batch.length;
    remove(batch);
    return { ok: true };
  }

  async function doFlush(): Promise<number> {
    await restore();
    const url = resolveBaseUrl(o.baseUrl);
    if (offlineOnly() || !url || queue.length === 0) return 0;
    const token = await (o.getToken ?? getToken)();
    if (!token) return 0;
    if (pausedToken !== undefined) {
      if (token === pausedToken) return 0; // still the token that got the 401
      pausedToken = undefined;
    }
    cancelTimer();
    const tally: Tally = { sent: 0, badRequest: 0, rejected: 0 };
    let failed: Extract<Outcome, { ok: false }> | undefined;
    while (queue.length) {
      const r = await post(queue.slice(0, o.batchSize ?? 500), url, token, tally);
      if (!r.ok) {
        failed = r;
        break;
      }
    }
    dropped(tally.badRequest, "bad_request");
    dropped(tally.rejected, "rejected");
    if (failed?.unauthorized) {
      pausedToken = token;
    } else if (failed) {
      failures += 1;
      ensureTimer(failed.retryAfterMs ?? backoffMs(failures));
    } else {
      failures = 0;
      ensureTimer(); // records queued while flushing
    }
    return tally.sent;
  }

  function flush(): Promise<number> {
    return (flushing ??= doFlush().finally(() => (flushing = undefined)));
  }

  function stop(): void {
    unsubscribeForeground?.();
    unsubscribeForeground = undefined;
    started = false;
    cancelTimer();
  }

  return {
    enqueue(record) {
      queue.push(record);
      if (queue.length > maxQueue()) {
        dropped(queue.length - maxQueue(), "overflow");
        queue.splice(0, queue.length - maxQueue());
      }
      persist();
      if (queue.length >= (o.flushSize ?? 20)) void flush().catch(() => undefined);
      else ensureTimer();
    },
    flush,
    start() {
      if (offlineOnly()) return Promise.resolve(0);
      if (!started) {
        started = true;
        unsubscribeForeground = (o.onForeground ?? onForeground)(() => void flush().catch(() => undefined));
      }
      return flush();
    },
    stop,
    pending: () => queue.slice(),
    configure(next) {
      o = { ...o, ...next };
      if (next.storage || next.storageKey) storage = undefined;
    },
    reset() {
      stop();
      queue = [];
      o = { ...initial };
      storage = undefined;
      restored = undefined;
      flushing = undefined;
      failures = 0;
      pausedToken = undefined;
    },
  };
}
