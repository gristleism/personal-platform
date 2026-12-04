import { configureTokenStore } from "./auth/tokenStore";
import { exposeErrorsAs } from "./errors";
import { exposeTelemetryAs } from "./telemetry";
import { configureThemePreference } from "@platform/ui/theme/preference";

export type PlatformAppConfig = {
  /** Storage keys; keep an existing app's keys so installs keep their sign-in and settings. */
  storageKeys?: { token?: string; pendingPairing?: string; theme?: string };
  /** Names of the web `window` globals that expose telemetry and reported errors to tests and agents. */
  globals?: { telemetry?: string; errors?: string };
};

/**
 * One call at app start, before anything reads a token or the theme choice
 * (import it first in the root layout).
 */
export function configurePlatformApp(config: PlatformAppConfig): void {
  const k = config.storageKeys ?? {};
  configureTokenStore({ ...(k.token ? { token: k.token } : {}), ...(k.pendingPairing ? { pendingPairing: k.pendingPairing } : {}) });
  if (k.theme) configureThemePreference({ storageKey: k.theme });
  if (config.globals?.telemetry) exposeTelemetryAs(config.globals.telemetry);
  if (config.globals?.errors) exposeErrorsAs(config.globals.errors);
}
