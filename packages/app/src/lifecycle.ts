import { AppState, Platform } from "react-native";

/** Calls `cb` whenever the app returns to the foreground (web: the page becomes visible); returns an unsubscribe. */
export function onForeground(cb: () => void): () => void {
  if (Platform.OS === "web") {
    const doc = (globalThis as unknown as { document?: Document }).document;
    if (!doc) return () => undefined;
    const handler = () => {
      if (doc.visibilityState === "visible") cb();
    };
    doc.addEventListener("visibilitychange", handler);
    return () => doc.removeEventListener("visibilitychange", handler);
  }
  const sub = AppState.addEventListener("change", (s) => {
    if (s === "active") cb();
  });
  return () => sub.remove();
}
