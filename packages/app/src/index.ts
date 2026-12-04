/**
 * @platform/app: the Expo / React Native kit shared by the personal apps.
 *
 *   theme        tokens (the design system's visual values), ThemeProvider, useTheme/useUnitTheme/useStyles,
 *                UnitSurface, the light/dark preference
 *   primitives   Body, Title, Meta, Excerpt, Button, IconButton, Row, Stack, TextField
 *   storage      keyStorage (one persisted string per key)
 *   auth         token store, session (+ onSignedIn / onTokenChange hooks), Sign in with Apple,
 *                device pairing, SignInScreen (subpath "@platform/app/auth/SignInScreen")
 *   http         base url, fixture mode, ApiError, postJson, createHttp, 401 -> notifyUnauthorized
 *   errors       reportError, installGlobalErrorHandlers (POST /v1/errors)
 *   telemetry    mark, flush (POST /v1/telemetry)
 *   lifecycle    onForeground
 *   widget       registerWidgetSource / clearWidgetSource (iOS keychain item for the home-screen widget),
 *                setWidgetReloader / reloadWidgets
 *   testHooks    webQueryParam and the web hooks the platform reads (?theme, ?signin, ?apple)
 *   eslint       themeRules / themeRestrictions (subpath "@platform/app/eslint", CommonJS)
 *
 * `configurePlatformApp` sets the app's storage keys and window globals in one call.
 */
export * from "./theme";
export * from "./theme/preference";
export * from "./primitives";
export * from "./storage/kv";
export * from "./auth";
export { SignInScreen, type SignInCopy } from "./auth/SignInScreen";
export * from "./http/client";
export * from "./errors";
export * from "./telemetry";
export * from "./lifecycle";
export * from "./testHooks";
export * from "./widget";
export { configurePlatformApp, type PlatformAppConfig } from "./configure";
