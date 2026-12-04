import { Platform } from "react-native";
import Constants from "expo-constants";
import { PairingClaimResponse, PairingStartResponse, PAIRING_POLL_SECONDS } from "@platform/contracts";
import { ApiError, postJson, resolveBaseUrl } from "../http/client";
import { onForeground } from "../lifecycle";
import { clearPendingPairing, getPendingPairing, setPendingPairing, type PendingPairing } from "./tokenStore";

/**
 * Device pairing (contract: @platform/contracts src/pairing.ts). The app starts a
 * pairing, shows the code, and polls /claim until the owner has had it
 * approved. The pending pairing (with its secret) is saved so that when iOS
 * suspends or kills the app while the owner is in another app, the same code
 * is still shown and claimable on return.
 */

export type PairingState =
  | { status: "starting" }
  | { status: "waiting"; code: string; expiresAt: string; offline: boolean }
  | { status: "expired" }
  | { status: "error"; message: string; retrying: boolean }
  | { status: "done" };

export const MSG_OFFLINE = "No connection. Trying again.";
export const MSG_RATE_LIMITED = "Too many codes are open right now. Try again in a few minutes.";
export const MSG_SERVER = "The server did not answer properly. Trying again.";

export class PairingError extends Error {
  constructor(
    readonly kind: "network" | "rate_limited" | "gone" | "server",
    message?: string,
  ) {
    super(message ?? kind);
    this.name = "PairingError";
  }
}

export type PairingNet = { baseUrl?: string; fetchImpl?: typeof fetch };

async function post(path: string, body: unknown, net: PairingNet) {
  try {
    return await postJson(path, body, net);
  } catch (e) {
    throw new PairingError("network", e instanceof ApiError ? e.message : undefined);
  }
}

/** POST /v1/auth/pair/start. */
export async function startPairing(deviceName: string, net: PairingNet = {}): Promise<PairingStartResponse> {
  const { status, json } = await post("/v1/auth/pair/start", { deviceName }, net);
  if (status === 429) throw new PairingError("rate_limited");
  const parsed = PairingStartResponse.safeParse(json);
  if (status !== 200 && status !== 201) throw new PairingError("server", `start failed: ${status}`);
  if (!parsed.success) throw new PairingError("server", "invalid start response");
  return parsed.data;
}

/** POST /v1/auth/pair/claim. A 404 (unknown, spent or wrong secret) throws kind "gone". */
export async function claimPairing(pairingId: string, secret: string, net: PairingNet = {}): Promise<PairingClaimResponse> {
  const { status, json } = await post("/v1/auth/pair/claim", { pairingId, secret }, net);
  if (status === 404) throw new PairingError("gone");
  if (status !== 200) throw new PairingError("server", `claim failed: ${status}`);
  const parsed = PairingClaimResponse.safeParse(json);
  if (!parsed.success) throw new PairingError("server", "invalid claim response");
  return parsed.data;
}

export type TokenCheck = "ok" | "unauthorized" | "network";

/** Checks a pasted token with a cheap authenticated GET of `path` (the app picks one). Only a 200 is "ok". */
export async function verifyToken(token: string, path: string, net: PairingNet = {}): Promise<TokenCheck> {
  const base = resolveBaseUrl(net.baseUrl);
  if (!base) return "network";
  try {
    const res = await (net.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a)))(`${base}${path}`, {
      headers: { accept: "application/json", authorization: `Bearer ${token}` },
    });
    if (res.status === 200) return "ok";
    return res.status === 401 ? "unauthorized" : "network";
  } catch {
    return "network";
  }
}

export function defaultDeviceName(): string {
  const name = (Constants as { deviceName?: string | null }).deviceName;
  if (name && name.trim()) return name.trim().slice(0, 100);
  return Platform.OS === "web" ? "Web" : "iPhone";
}

export type PairingStorage = {
  get(): Promise<PendingPairing | null>;
  set(p: PendingPairing): Promise<void>;
  clear(): Promise<void>;
};

export type PairingControllerOptions = {
  /** Called with the token once approved (the sign-in screen passes `signIn` from ./session). Must store it. */
  onApproved: (token: string) => Promise<void>;
  deviceName?: () => string;
  net?: PairingNet;
  storage?: PairingStorage;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  subscribeForeground?: (cb: () => void) => () => void;
  /** Delay before retrying a start that failed for lack of a connection. */
  retryStartMs?: number;
};

export type PairingController = ReturnType<typeof createPairingController>;

export function createPairingController(opts: PairingControllerOptions) {
  const storage: PairingStorage = opts.storage ?? { get: getPendingPairing, set: setPendingPairing, clear: clearPendingPairing };
  const now = opts.now ?? (() => Date.now());
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const subscribeForeground = opts.subscribeForeground ?? onForeground;
  const deviceName = opts.deviceName ?? defaultDeviceName;
  const retryStartMs = opts.retryStartMs ?? 10_000;

  let state: PairingState = { status: "starting" };
  const listeners = new Set<() => void>();
  let pairing: (PendingPairing & { pollMs: number }) | null = null;
  let timer: unknown;
  let unsubForeground: (() => void) | undefined;
  /** Bumped by every start/stop so work from an older run is ignored. */
  let run = 0;
  let polling = 0;
  /** Automatic fresh starts after an expired or gone pairing: once per `start()`/`restart()`. */
  let autoRestarts = 0;

  const set = (next: PairingState) => {
    state = next;
    for (const l of [...listeners]) l();
  };
  const cancelTimer = () => {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  };
  const schedule = (fn: () => void, ms: number) => {
    cancelTimer();
    timer = setTimer(() => {
      timer = undefined;
      fn();
    }, ms);
  };
  const net = () => opts.net ?? {};

  const show = (offline: boolean) => {
    if (!pairing) return;
    set({ status: "waiting", code: pairing.code, expiresAt: pairing.expiresAt, offline });
  };

  async function begin(id: number) {
    set({ status: "starting" });
    let res: PairingStartResponse;
    try {
      res = await startPairing(deviceName(), net());
    } catch (e) {
      if (id !== run) return;
      if (e instanceof PairingError && e.kind === "rate_limited") {
        set({ status: "error", message: MSG_RATE_LIMITED, retrying: false });
        return;
      }
      const network = !(e instanceof PairingError) || e.kind === "network";
      set({ status: "error", message: network ? MSG_OFFLINE : MSG_SERVER, retrying: true });
      schedule(() => void begin(id), retryStartMs);
      return;
    }
    if (id !== run) return;
    pairing = {
      pairingId: res.pairingId,
      secret: res.secret,
      code: res.code,
      expiresAt: res.expiresAt,
      pollIntervalSeconds: res.pollIntervalSeconds,
      pollMs: Math.max(1, res.pollIntervalSeconds || PAIRING_POLL_SECONDS) * 1000,
    };
    await storage.set({ pairingId: res.pairingId, secret: res.secret, code: res.code, expiresAt: res.expiresAt, pollIntervalSeconds: res.pollIntervalSeconds }).catch(() => undefined);
    if (id !== run) return;
    show(false);
    schedule(() => void poll(id), pairing.pollMs);
  }

  async function startFresh(id: number) {
    pairing = null;
    await storage.clear().catch(() => undefined);
    if (id !== run) return;
    await begin(id);
  }

  async function poll(id: number) {
    if (id !== run || !pairing || polling === id) return;
    polling = id;
    cancelTimer();
    const current = pairing;
    try {
      let res: PairingClaimResponse;
      try {
        res = await claimPairing(current.pairingId, current.secret, net());
      } catch (e) {
        if (id !== run) return;
        if (e instanceof PairingError && e.kind === "gone") return await gone(id);
        // Offline or a server hiccup: keep the code, try again on the next tick.
        show(true);
        schedule(() => void poll(id), current.pollMs);
        return;
      }
      if (id !== run) return;
      if (res.status === "approved") {
        cancelTimer();
        try {
          await opts.onApproved(res.token);
        } catch {
          if (id !== run) return;
          // The token is spent on the server and could not be stored; only a new pairing helps.
          pairing = null;
          await storage.clear().catch(() => undefined);
          set({ status: "error", message: "Could not save the sign-in on this phone. Get a new code.", retrying: false });
          return;
        }
        await storage.clear().catch(() => undefined);
        pairing = null;
        if (id === run) set({ status: "done" });
        return;
      }
      if (res.status === "expired") return await gone(id);
      show(false);
      schedule(() => void poll(id), current.pollMs);
    } finally {
      if (polling === id) polling = 0;
    }
  }

  /** The pairing is expired or unknown to the server: forget it, and start a new one once on our own. */
  async function gone(id: number) {
    pairing = null;
    await storage.clear().catch(() => undefined);
    if (id !== run) return;
    if (autoRestarts < 1) {
      autoRestarts++;
      await begin(id);
    } else {
      set({ status: "expired" });
    }
  }

  return {
    getState: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    /** Reuses a saved, unexpired pairing, or starts a new one. */
    async start(): Promise<void> {
      const id = ++run;
      cancelTimer();
      unsubForeground?.();
      unsubForeground = subscribeForeground(() => {
        if (id === run && pairing && state.status === "waiting") void poll(id);
      });
      autoRestarts = 0;
      set({ status: "starting" });
      const saved = await storage.get().catch(() => null);
      if (id !== run) return;
      const expiry = saved ? Date.parse(saved.expiresAt) : NaN;
      if (saved && Number.isFinite(expiry) && expiry > now()) {
        pairing = { ...saved, pollMs: Math.max(1, saved.pollIntervalSeconds || PAIRING_POLL_SECONDS) * 1000 };
        show(false);
        // Poll at once: it may have been approved while the app was away.
        void poll(id);
        return;
      }
      if (saved) await storage.clear().catch(() => undefined);
      if (id !== run) return;
      await begin(id);
    },
    /** "Get a new code": drops the current pairing and starts another. */
    async restart(): Promise<void> {
      const id = ++run;
      cancelTimer();
      autoRestarts = 0;
      await startFresh(id);
    },
    /** Stops polling and listening (unmount). The saved pairing stays so it survives. */
    stop(): void {
      run++;
      cancelTimer();
      unsubForeground?.();
      unsubForeground = undefined;
    },
  };
}
