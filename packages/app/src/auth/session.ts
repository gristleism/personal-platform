import { useSyncExternalStore } from "react";
import { isFixtureMode, setUnauthorizedHandler } from "../http/client";
import { clearToken, getToken, setToken } from "./tokenStore";

/**
 * Who is signed in. `loading` until the stored token has been read, then
 * `signedOut` (show the sign-in screen) or `signedIn` (show the app). In
 * fixture mode (bundled data, no API) the session is always `signedIn` and
 * never touches storage, so tests, perf and screenshots are unaffected.
 *
 * Apps hook in with `onTokenChange` (awaited, after the stored token was read,
 * written or cleared, e.g. to prime authenticated media) and `onSignedIn` (not
 * awaited, once signed in, e.g. to start an event queue). Register them before
 * `initSession()`.
 */
export type SessionStatus = "loading" | "signedOut" | "signedIn";

export type SessionDeps = {
  useFixtures: boolean;
  getToken?: () => Promise<string | null>;
  setToken?: (token: string) => Promise<void>;
  clearToken?: () => Promise<void>;
  /** Awaited (errors ignored) after the token was read with a value, written or cleared. Default: the `onTokenChange` hooks. */
  onTokenChange?: () => Promise<unknown>;
  /** Called (not awaited, errors ignored) once signed in. Default: the `onSignedIn` hooks. */
  onSignedIn?: () => unknown;
};

const tokenChangeHooks = new Set<() => unknown>();
const signedInHooks = new Set<() => unknown>();

/** Registers a hook run after the stored token changed (see `SessionDeps.onTokenChange`); returns an unregister. */
export function onTokenChange(fn: () => unknown): () => void {
  tokenChangeHooks.add(fn);
  return () => void tokenChangeHooks.delete(fn);
}

/** Registers a hook run once the session is signed in (see `SessionDeps.onSignedIn`); returns an unregister. */
export function onSignedIn(fn: () => unknown): () => void {
  signedInHooks.add(fn);
  return () => void signedInHooks.delete(fn);
}

/** Calls `fn` now; a throw or rejection becomes a resolved undefined. */
function safely(fn: () => unknown): Promise<unknown> {
  try {
    return Promise.resolve(fn()).catch(() => undefined);
  } catch {
    return Promise.resolve(undefined);
  }
}
const runTokenChangeHooks = async (): Promise<void> => {
  await Promise.all([...tokenChangeHooks].map(safely));
};
const runSignedInHooks = (): void => {
  for (const fn of [...signedInHooks]) void safely(fn);
};

export function createSession(deps: SessionDeps) {
  const read = deps.getToken ?? getToken;
  const write = deps.setToken ?? setToken;
  const wipe = deps.clearToken ?? clearToken;
  const prime = (): Promise<unknown> => safely(deps.onTokenChange ?? runTokenChangeHooks);
  const kick = () => void safely(deps.onSignedIn ?? runSignedInHooks);
  let status: SessionStatus = deps.useFixtures ? "signedIn" : "loading";
  const listeners = new Set<() => void>();
  const set = (next: SessionStatus) => {
    if (next === status) return;
    status = next;
    for (const l of [...listeners]) l();
  };
  let initialised = false;

  return {
    getStatus: () => status,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    /** Reads the stored token once. */
    async init(): Promise<void> {
      if (deps.useFixtures || initialised) return;
      initialised = true;
      const token = await read().catch(() => null);
      if (token) await prime().catch(() => undefined);
      // A sign-in or sign-out that happened while reading wins.
      if (status === "loading") set(token ? "signedIn" : "signedOut");
      if (token && status === "signedIn") kick();
    },
    async signIn(token: string): Promise<void> {
      if (deps.useFixtures) return;
      initialised = true;
      await write(token);
      await prime().catch(() => undefined);
      set("signedIn");
      kick();
    },
    async signOut(): Promise<void> {
      if (deps.useFixtures) return;
      initialised = true;
      set("signedOut");
      await wipe().catch(() => undefined);
      await prime().catch(() => undefined);
    },
  };
}

export type Session = ReturnType<typeof createSession>;

let defaultSession: Session | undefined;
/** The app's session; fixture mode as for the default API client (`isFixtureMode()`). */
export function getSession(): Session {
  return (defaultSession ??= createSession({ useFixtures: isFixtureMode() }));
}

export const initSession = (): Promise<void> => getSession().init();
export const signIn = (token: string): Promise<void> => getSession().signIn(token);
export const signOut = (): Promise<void> => getSession().signOut();

/** Re-read on every render; the store is created on first use. */
export function useSession(): SessionStatus {
  const s = getSession();
  return useSyncExternalStore(s.subscribe, s.getStatus, s.getStatus);
}

// Any 401 on an authenticated request signs out (data the app cached on disk stays).
setUnauthorizedHandler(() => void getSession().signOut());
