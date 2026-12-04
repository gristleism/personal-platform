import { useSyncExternalStore } from "react";
import { keyStorage, type KeyStorage } from "../storage/kv";
import type { Scheme } from "./tokens";

/**
 * The user's "Light or dark" choice (Settings, Appearance): follow the
 * system, or always light or dark. Saved on the device under the key set with
 * `configureThemePreference` (before the first `getThemePreference()`);
 * `ThemeProvider` reads it.
 */
export type ThemeChoice = "system" | "light" | "dark";
export const THEME_CHOICES: readonly ThemeChoice[] = ["system", "light", "dark"];
export const THEME_CHOICE_LABEL: Record<ThemeChoice, string> = { system: "System", light: "Light", dark: "Dark" };
/** Default storage key; an app that already saved the choice elsewhere passes its own key. */
export const DEFAULT_THEME_STORAGE_KEY = "app_theme_v1";
let storageKey = DEFAULT_THEME_STORAGE_KEY;

/** Sets the storage key of the default preference. Call before the first `getThemePreference()`. */
export function configureThemePreference(opts: { storageKey: string }): void {
  storageKey = opts.storageKey;
}
export const themeStorageKey = (): string => storageKey;

export function createThemePreference(storage: KeyStorage = keyStorage(storageKey)) {
  let choice: ThemeChoice = "system";
  let loading: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const set = (next: ThemeChoice) => {
    if (next === choice) return;
    choice = next;
    for (const l of [...listeners]) l();
  };
  return {
    get: () => choice,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    /** Reads the saved choice once. */
    load(): Promise<void> {
      return (loading ??= storage.load().then((raw) => {
        if ((THEME_CHOICES as readonly string[]).includes(raw ?? "")) set(raw as ThemeChoice);
      }));
    },
    choose(next: ThemeChoice) {
      set(next);
      void storage.save(next);
    },
  };
}

let pref: ReturnType<typeof createThemePreference> | undefined;
export const getThemePreference = () => (pref ??= createThemePreference());

export function useThemeChoice(): ThemeChoice {
  const p = getThemePreference();
  return useSyncExternalStore(p.subscribe, p.get, p.get);
}

/** The scheme a choice forces, or null to follow the system. */
export const schemeOf = (choice: ThemeChoice): Scheme | null => (choice === "system" ? null : choice);
/** System, then Light, then Dark, then System again. */
export const nextThemeChoice = (choice: ThemeChoice): ThemeChoice => THEME_CHOICES[(THEME_CHOICES.indexOf(choice) + 1) % THEME_CHOICES.length]!;
