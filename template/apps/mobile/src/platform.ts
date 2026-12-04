import { configurePlatformApp } from "@platform/app";
import { ERRORS_GLOBAL, TELEMETRY_GLOBAL, TOKEN_PREFIX } from "./appInfo";

/**
 * The app's settings for @platform/app: storage keys and web globals. Imported first by the root layout,
 * before anything reads a token or the theme choice. Never change a key once the app is installed
 * (installs would lose their sign-in or theme choice).
 */
configurePlatformApp({
  storageKeys: { token: `${TOKEN_PREFIX}_api_token`, pendingPairing: `${TOKEN_PREFIX}_pending_pairing`, theme: `${TOKEN_PREFIX}_theme_v1` },
  globals: { telemetry: TELEMETRY_GLOBAL, errors: ERRORS_GLOBAL },
});
