import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Loading data on a screen: `useLoad` loads on mount, when its key changes and after any change the app
 * announces (a `createChangeBus` the API client emits on after a write), keeping the last data while it
 * reloads; `usePoll` reloads on an interval while something is running (pass `active && isFocused`, e.g.
 * with expo-router's `useIsFocused()`, so a hidden screen stops asking).
 */

export type ChangeBus<C> = {
  /** Subscribes; returns the unsubscribe. */
  on(fn: (change: C) => void): () => void;
  emit(change: C): void;
};

/** A tiny event bus for "data changed" notices (the API client emits after a write; screens reload). */
export function createChangeBus<C = void>(): ChangeBus<C> {
  const listeners = new Set<(change: C) => void>();
  return {
    on(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    emit(change) {
      for (const fn of [...listeners]) fn(change);
    },
  };
}

export type Loaded<T> = { data: T | undefined; error: string | null; reload: () => void };

/**
 * Loads `load()` on mount, when `key` changes, and on every notice from `subscribe` (e.g. `bus.on`), so
 * every mounted screen stays current. Keeps the last data while reloading; only the newest answer counts.
 */
export function useLoad<T>(load: () => Promise<T>, key = "", subscribe?: (fn: () => void) => () => void): Loaded<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  const live = useRef(true);
  const seq = useRef(0);

  const reload = useCallback(() => {
    const n = ++seq.current;
    loadRef
      .current()
      .then((d) => {
        if (!live.current || n !== seq.current) return;
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!live.current || n !== seq.current) return;
        setError(e instanceof Error ? e.message : "Could not load");
      });
  }, []);

  useEffect(() => {
    live.current = true;
    reload();
    const off = subscribe?.(() => reload());
    return () => {
      live.current = false;
      off?.();
    };
    // `subscribe` is a module-level function in practice; a new one each render must not reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload, key]);

  return { data, error, reload };
}

/** Default interval of `usePoll`. */
export const POLL_MS = 5000;

/** Calls `reload` every `ms` while `active` (and stops when it turns false or the component unmounts). */
export function usePoll(active: boolean, reload: () => void, ms = POLL_MS): void {
  const reloadRef = useRef(reload);
  useEffect(() => {
    reloadRef.current = reload;
  });
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => reloadRef.current(), ms);
    return () => clearInterval(timer);
  }, [active, ms]);
}
