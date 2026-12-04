import { useSyncExternalStore } from "react";
import { keyStorage, type KeyStorage } from "./kv";

/**
 * A small persisted value for UI preferences (how a page is displayed, a last-used tab): kept in memory,
 * saved as JSON under one key, read leniently on `load()` (`parse` gets the raw string and returns a
 * whole value; a broken one should give the default). `usePersisted(store)` re-renders on change.
 */
export type PersistedStore<T> = {
  get(): T;
  subscribe(fn: () => void): () => void;
  load(): Promise<void>;
  set(next: T | ((current: T) => T)): void;
};

export function createPersistedStore<T>({
  key,
  initial,
  parse,
  storage = keyStorage(key),
}: {
  key: string;
  initial: T;
  parse: (raw: string) => T;
  storage?: KeyStorage;
}): PersistedStore<T> {
  let value = initial;
  let loading: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const l of [...listeners]) l();
  };
  return {
    get: () => value,
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    load() {
      return (loading ??= storage.load().then((raw) => {
        if (raw === null) return;
        value = parse(raw);
        emit();
      }));
    },
    set(next) {
      value = typeof next === "function" ? (next as (c: T) => T)(value) : next;
      emit();
      void storage.save(JSON.stringify(value));
    },
  };
}

export function usePersisted<T>(store: PersistedStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
