import { Platform } from "react-native";
import { ERROR_MESSAGE_MAX, ERROR_REPORT_MAX, ERROR_STACK_MAX, type ErrorReport } from "@platform/contracts";
import { getToken } from "../auth/tokenStore";
import { fixturesForced, notifyUnauthorized } from "../http/client";
import { mark } from "../telemetry";

/**
 * JS error reporting. `reportError` records telemetry `js_error` (tags: where,
 * message) and queues the error for `POST /v1/errors` (stored as source
 * `app`, readable with `GET /v1/errors?source=app`). Reports are kept in
 * memory (exposed on web as `window[<name>]`, default `__APP_ERRORS__`, set
 * with `exposeErrorsAs`), sent in batches when an API url and token exist,
 * and capped per minute so a render loop cannot flood the API. Sources: the
 * app's error boundaries, and the global
 * handlers (`installGlobalErrorHandlers`: ErrorUtils on native, window error /
 * unhandledrejection on web).
 */

export type ReportedError = ErrorReport & { where: string };

const MAX_PER_MINUTE = 20;
const SEND_DELAY_MS = 2_000;

export type ErrorsConfig = { baseUrl?: string; fetchImpl?: typeof fetch; getToken?: () => Promise<string | null>; autoSend?: boolean };

let config: ErrorsConfig = {};
const recent: ReportedError[] = [];
let pending: ErrorReport[] = [];
let windowStart = 0;
let inWindow = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let installed = false;

let globalName = "__APP_ERRORS__";

function expose(): void {
  const g = globalThis as unknown as { window?: Record<string, unknown> };
  if (g.window) g.window[globalName] = recent;
}
expose();

/** Exposes the reported errors on web as `window[name]` instead (the previous name is removed). */
export function exposeErrorsAs(name: string): void {
  const g = globalThis as unknown as { window?: Record<string, unknown> };
  if (g.window && name !== globalName) delete g.window[globalName];
  globalName = name;
  expose();
}

export function configureErrors(next: ErrorsConfig): void {
  config = { ...config, ...next };
}

const baseUrl = () => (config.baseUrl ?? process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/$/, "");
const offline = () => !baseUrl() || fixturesForced();

function describe(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) return { message: error.message || error.name || "Error", stack: error.stack };
  if (typeof error === "string") return { message: error };
  try {
    return { message: JSON.stringify(error) ?? String(error) };
  } catch {
    return { message: String(error) };
  }
}

/** Records one error. Never throws. */
export function reportError(error: unknown, where: string, detail?: Record<string, unknown>): void {
  try {
    const now = Date.now();
    if (now - windowStart > 60_000) {
      windowStart = now;
      inWindow = 0;
    }
    if (++inWindow > MAX_PER_MINUTE) return;
    const { message, stack } = describe(error);
    const report: ErrorReport = {
      message: message.slice(0, ERROR_MESSAGE_MAX) || "Error",
      ...(stack ? { stack: stack.slice(0, ERROR_STACK_MAX) } : {}),
      at: new Date(now).toISOString(),
      detail: { where, platform: Platform.OS, ...detail },
    };
    recent.push({ ...report, where });
    if (recent.length > 100) recent.splice(0, recent.length - 100);
    mark("js_error", 1, { where: where.slice(0, 64), message: report.message.slice(0, 128) });
    if (offline()) return;
    pending.push(report);
    if (pending.length > ERROR_REPORT_MAX) pending = pending.slice(-ERROR_REPORT_MAX);
    if (config.autoSend !== false && timer === undefined) timer = setTimeout(() => void sendErrors(), SEND_DELAY_MS);
  } catch {
    /* reporting must never throw */
  }
}

/** Sends queued reports. Returns how many were accepted (0 when skipped or failed; they stay queued). */
export async function sendErrors(): Promise<number> {
  timer = undefined;
  if (offline() || !pending.length) return 0;
  const token = await (config.getToken ?? getToken)();
  if (!token) return 0;
  const batch = pending;
  pending = [];
  try {
    const res = await (config.fetchImpl ?? fetch)(`${baseUrl()}/v1/errors`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ errors: batch }),
    });
    if (res.status === 401) notifyUnauthorized();
    // 400: this batch can never be accepted; drop it rather than retry forever.
    if (!res.ok && res.status !== 400) throw new Error(`errors ${res.status}`);
    return res.ok ? batch.length : 0;
  } catch {
    pending = batch.concat(pending).slice(-ERROR_REPORT_MAX);
    return 0;
  }
}

type ErrorUtilsT = { getGlobalHandler(): (e: unknown, fatal?: boolean) => void; setGlobalHandler(h: (e: unknown, fatal?: boolean) => void): void };

/** Reports uncaught errors and unhandled promise rejections (once per app). */
export function installGlobalErrorHandlers(): void {
  if (installed) return;
  installed = true;
  const g = globalThis as unknown as {
    ErrorUtils?: ErrorUtilsT;
    addEventListener?: (type: string, fn: (e: { error?: unknown; message?: string; reason?: unknown }) => void) => void;
  };
  if (Platform.OS === "web") {
    g.addEventListener?.("error", (e) => reportError(e.error ?? e.message ?? "Script error", "window.error"));
    g.addEventListener?.("unhandledrejection", (e) => reportError(e.reason ?? "Unhandled rejection", "unhandledrejection"));
    return;
  }
  const eu = g.ErrorUtils;
  if (!eu) return;
  const previous = eu.getGlobalHandler();
  eu.setGlobalHandler((error, fatal) => {
    reportError(error, fatal ? "global.fatal" : "global");
    previous?.(error, fatal);
  });
}

export const getReportedErrors = (): ReportedError[] => recent.slice();

/** Test helper. */
export function _resetErrors(): void {
  recent.length = 0;
  pending = [];
  config = {};
  windowStart = 0;
  inWindow = 0;
  if (timer) clearTimeout(timer);
  timer = undefined;
  expose();
}
