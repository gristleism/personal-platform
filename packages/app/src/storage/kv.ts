import { Platform } from "react-native";

/** One persisted string value. Never throws: a failed read returns null, a failed write keeps memory state. */
export type KeyStorage = {
  load(): Promise<string | null>;
  save(value: string): Promise<void>;
};

/**
 * Persistent storage for one key: localStorage on web, a JSON file in the
 * document directory on native. Shared by the event queue and the batch store.
 */
export function keyStorage(key: string): KeyStorage {
  if (Platform.OS === "web") {
    return {
      load: async () => {
        try {
          return globalThis.localStorage?.getItem(key) ?? null;
        } catch {
          return null;
        }
      },
      save: async (v) => {
        try {
          globalThis.localStorage?.setItem(key, v);
        } catch {
          /* storage full or blocked: the value stays in memory */
        }
      },
    };
  }
  // Loaded lazily so the web bundle and Jest never touch the native module.
  const file = () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("expo-file-system") as typeof import("expo-file-system");
    return new fs.File(fs.Paths.document, `${key}.json`);
  };
  return {
    load: async () => {
      try {
        const f = file();
        return f.exists ? await f.text() : null;
      } catch {
        return null;
      }
    },
    save: async (v) => {
      try {
        file().write(v);
      } catch {
        /* keep in memory */
      }
    },
  };
}
