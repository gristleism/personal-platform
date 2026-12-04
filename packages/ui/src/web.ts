import { Platform } from "react-native";

/**
 * Web-only query parameters (Playwright, screenshots). They do nothing on native.
 * `@platform/app/testHooks` re-exports these and adds the app kit's own (`?signin`, `?apple`).
 *
 *   ?theme=dark|light   force a colour scheme instead of following the system (ThemeProvider)
 */
export function webQueryParam(name: string): string | null {
  if (Platform.OS !== "web") return null;
  try {
    const search = (globalThis as { location?: { search?: string } }).location?.search ?? "";
    return new URLSearchParams(search).get(name);
  } catch {
    return null;
  }
}

export function forcedScheme(): "light" | "dark" | null {
  const t = webQueryParam("theme");
  return t === "dark" || t === "light" ? t : null;
}
