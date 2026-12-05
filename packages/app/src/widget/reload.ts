import { Platform } from "react-native";

/**
 * Asks WidgetKit to reload the home-screen widget's timelines, through `@bacons/apple-targets`
 * (`ExtensionStorage.reloadWidget()`). Only for the app that hosts the widget extension, which installs
 * `@bacons/apple-targets` itself: import this subpath (`@platform/app/widget/reload`) only there, so other
 * apps never bundle it. iOS only; the module is loaded lazily so the web bundle and Jest never touch it.
 */

type AppleTargets = { ExtensionStorage: { reloadWidget(name?: string): void } };

export type ReloadDeps = {
  platform?: string;
  /** Loads @bacons/apple-targets. Only called on iOS. */
  loadModule?: () => AppleTargets;
};

function loadAppleTargets(): AppleTargets {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("@bacons/apple-targets") as AppleTargets;
}

/** Reloads every widget timeline of the app. Returns whether a reload was asked for; never throws. */
export function reloadWidgetTimelines(deps: ReloadDeps = {}): boolean {
  if ((deps.platform ?? Platform.OS) !== "ios") return false;
  try {
    (deps.loadModule ?? loadAppleTargets)().ExtensionStorage.reloadWidget();
    return true;
  } catch {
    return false;
  }
}
