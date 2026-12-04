# @platform/app

The Expo / React Native kit shared by the personal apps (Expo SDK 58, React Native 0.88, React 19.3; all
peer dependencies). No product code. Subpath exports:

| import | what |
| --- | --- |
| `@platform/app` | everything below, plus `configurePlatformApp({storageKeys, globals})` (call once at start, first import of the root layout) |
| `@platform/app/theme` | `ThemeProvider`, `useTheme`, `useUnitTheme`, `useStyles(makeStyles)`, `stylesFor`, `UnitSurface kind="paper"\|"turn"`, `makeTheme` |
| `@platform/app/theme/tokens` | the tokens: the ONLY file with visual values (are.na-matched palette light/dark + inverted surface, type scale, weights, spacing, gutter, radius 0, hairline, ...) |
| `@platform/app/theme/preference` | light/dark/system choice (`useThemeChoice`, `getThemePreference().choose`, `THEME_CHOICES`, labels) |
| `@platform/app/primitives` | `Body`, `Title`, `Meta`, `Excerpt`, `Button` (plain/primary/outline/solid/link), `IconButton`, `Row`, `Stack`, `TextField` |
| `@platform/app/storage` | `keyStorage(key)`: one persisted string per key (a file in the document directory on native, localStorage on web; the token itself is in SecureStore) |
| `@platform/app/auth` | token store, session (`useSession`, `initSession`, `signIn`, `signOut`, `onSignedIn`, `onTokenChange`), Sign in with Apple, device pairing controller |
| `@platform/app/auth/SignInScreen` | the sign-in screen (Apple first on iOS, pairing code, pasted token); the app passes its words and a token-check path |
| `@platform/app/http` | base url (`EXPO_PUBLIC_API_URL`), fixture mode (`EXPO_PUBLIC_USE_FIXTURES=1` or no url), `ApiError`, `postJson`, `createHttp`, 401 -> `notifyUnauthorized` (signs out) |
| `@platform/app/errors` | `reportError`, `installGlobalErrorHandlers` (`POST /v1/errors`) |
| `@platform/app/telemetry` | `mark`, `flush` (`POST /v1/telemetry`) |
| `@platform/app/lifecycle` | `onForeground` |
| `@platform/app/testHooks` | web-only hooks: `?theme=dark\|light`, `?signin=1`, `?apple=1`, `webQueryParam` |
| `@platform/app/eslint` | `themeRules({files, ignores})` (CommonJS): no literal colours, type values, radii, shadows or spacing numbers outside `tokens.ts` |

Known follow-up: `tokens.ts` still holds some sizes that only Better Everyday uses (`reader`, `player`,
`navBarHeight`, `segmentHeight`, `artSize`, `chatTranscript`, media sizes). They move into app token
extensions once the theme can be extended per app.

Checks: `pnpm --filter @platform/app typecheck`, `lint`, `test` (jest-expo: auth, session, pairing,
telemetry, and the lint rules themselves in `src/theme/lintRules.test.ts`).
