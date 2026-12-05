import { Platform } from "react-native";

/**
 * Asks WidgetKit to reload the home-screen widget's timelines, through `@bacons/apple-targets`
 * (`ExtensionStorage.reloadWidget()`). Only for the app that hosts the widget extension, which installs
 * `@bacons/apple-targets` itself and passes its loader, so the `require` is resolved from the app's own
 * folder (the bundler cannot find the package from this one):
 *
 * ```ts
 * // eslint-disable-next-line @typescript-eslint/no-require-imports
 * const loadModule = () => require("@bacons/apple-targets");
 * startWidget({ ...config, reloader: () => void reloadWidgetTimelines({ loadModule }) });
 * ```
 *
 * iOS only; the loader is called lazily, so the web bundle and Jest never touch the native module.
 */

type AppleTargets = { ExtensionStorage: { reloadWidget(name?: string): void } };

export type ReloadDeps = {
  platform?: string;
  /** Loads @bacons/apple-targets (the app's `() => require("@bacons/apple-targets")`). Only called on iOS. */
  loadModule: () => AppleTargets;
};

/** Reloads every widget timeline of the app. Returns whether a reload was asked for; never throws. */
export function reloadWidgetTimelines(deps: ReloadDeps): boolean {
  if ((deps.platform ?? Platform.OS) !== "ios") return false;
  try {
    deps.loadModule().ExtensionStorage.reloadWidget();
    return true;
  } catch {
    return false;
  }
}
