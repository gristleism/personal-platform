# @platform/app

The Expo / React Native kit shared by the personal apps (Expo SDK 58, React Native 0.88, React 19.3; all
peer dependencies). No product code. Subpath exports:

| import | what |
| --- | --- |
| `@platform/app` | everything below, plus `configurePlatformApp({storageKeys, globals})` (call once at start, first import of the root layout) |
| `@platform/app/theme` | `ThemeProvider`, `useTheme`, `useUnitTheme`, `useStyles(makeStyles)`, `stylesFor`, `UnitSurface kind="paper"\|"turn"`, `makeTheme` |
| `@platform/app/theme/tokens` | the tokens: the ONLY file with visual values (are.na-matched palette light/dark + inverted surface, type scale, weights, spacing, gutter, radius 0, hairline, ...) |
| `@platform/app/theme/preference` | light/dark/system choice (`useThemeChoice`, `getThemePreference().choose`, `THEME_CHOICES`, labels) |
| `@platform/app/primitives` | `Body`, `Title`, `Meta`, `Excerpt`, `Button` (plain/primary/outline/solid/link), `IconButton`, `Row`, `Stack`, `TextField`; blocks (are.na layout): `TopBar`, `SectionLabel`, `Card` (+ `TextAction`), `SegmentBar`, `TileStrip` + `Tile`, `Chip`/`Chips`, `TextTabBar` |
| `@platform/app/storage` | `keyStorage(key)`: one persisted string per key (a file in the document directory on native, localStorage on web; the token itself is in SecureStore) |
| `@platform/app/auth` | token store, session (`useSession`, `initSession`, `signIn`, `signOut`, `onSignedIn`, `onTokenChange`), Sign in with Apple, device pairing controller |
| `@platform/app/auth/SignInScreen` | the sign-in screen (Apple first on iOS, pairing code, pasted token); the app passes its words and a token-check path |
| `@platform/app/http` | base url (`EXPO_PUBLIC_API_URL`), fixture mode (`EXPO_PUBLIC_USE_FIXTURES=1` or no url), `ApiError`, `postJson`, `createHttp`, 401 -> `notifyUnauthorized` (signs out) |
| `@platform/app/errors` | `reportError`, `installGlobalErrorHandlers` (`POST /v1/errors`) |
| `@platform/app/telemetry` | `mark`, `flush` (`POST /v1/telemetry`) |
| `@platform/app/lifecycle` | `onForeground` |
| `@platform/app/testHooks` | web-only hooks: `?theme=dark\|light`, `?signin=1`, `?apple=1`, `webQueryParam` |
| `@platform/app/widget` | the unified iOS home-screen widget's sources: `registerWidgetSource({appId, name, baseUrl, scheme?, mintToken, accessGroup})` (iOS only: when no usable item exists, mints a `widget` token and stores the `WidgetSource` JSON in the shared keychain group), `readWidgetSource`, `clearWidgetSource(appId, accessGroup)` (sign-out), `setWidgetReloader(fn)` + `reloadWidgets()` (WidgetKit reload, at most once per 30 s, trailing call kept) |
| `@platform/app/eslint` | `themeRules({files, ignores})` (CommonJS): no literal colours, type values, radii, shadows or spacing numbers outside `tokens.ts` |

## Home-screen widget

One SwiftUI WidgetKit extension (hosted by one app) shows every app's `GET /v1/today` (`TodaySummary`,
`@platform/contracts`). Each app, once signed in on iOS, calls `registerWidgetSource` with a `mintToken`
that posts `POST /v1/auth/tokens {name: "Home widget", kind: "widget"}` with its device token, and the
app's shared access group (`<TEAMID>.<group>`, which must be in the app's and the widget's
`keychain-access-groups` entitlement). On sign-out it calls `clearWidgetSource` (and may revoke the token).
After a change the widget should show, it calls `reloadWidgets()`; the app plugs WidgetKit's
`reloadAllTimelines` in with `setWidgetReloader` (no reloader = no-op). Web and Android: every call is a no-op.

### Reading widget sources from Swift

Checked against expo-secure-store 58.0.3's `ios/SecureStoreModule.swift`. `registerWidgetSource` calls
`SecureStore.setItemAsync(appId, json, {keychainService: "personal.widget.sources", accessGroup,
keychainAccessible: AFTER_FIRST_UNLOCK})` without `requireAuthentication`, which writes one item:

- `kSecClass`: `kSecClassGenericPassword`.
- `kSecAttrService`: `"personal.widget.sources:no-auth"`. secure-store appends `":no-auth"` to the
  `keychainService` for items written without `requireAuthentication` (`":auth"` with it; the bare
  service is only its legacy alias, deleted after a write). Query the `:no-auth` string.
- `kSecAttrAccount`: the app id as **`Data`** (UTF-8 bytes of `appId`, e.g. `Data("better-everyday".utf8)`),
  not a `String`. `kSecAttrGeneric` holds the same bytes. When reading attributes back, decode the account
  with `String(data: account as! Data, encoding: .utf8)`.
- `kSecValueData`: UTF-8 bytes of the JSON `{appId, name, baseUrl, token, scheme?}` (`WidgetSource`).
- `kSecAttrAccessGroup`: the `accessGroup` passed in (full string with the team id prefix, e.g.
  `XGPA6VK8FF.net.bladestudy.shared`).
- `kSecAttrAccessible`: `kSecAttrAccessibleAfterFirstUnlock` (readable by the widget while the phone is
  locked after the first unlock since boot). No `kSecAttrAccessControl`, no biometric prompt.
- No `kSecAttrSynchronizable`: the item stays on the device (not in iCloud Keychain).

Enumerate every source from the widget with one query:

```swift
let query: [String: Any] = [
  kSecClass as String: kSecClassGenericPassword,
  kSecAttrService as String: "personal.widget.sources:no-auth",
  kSecAttrAccessGroup as String: "XGPA6VK8FF.net.bladestudy.shared",
  kSecMatchLimit as String: kSecMatchLimitAll,
  kSecReturnAttributes as String: true,
  kSecReturnData as String: true,
]
var out: CFTypeRef?
let status = SecItemCopyMatching(query as CFDictionary, &out)
// errSecSuccess -> [[String: Any]]; each item's kSecValueData is the WidgetSource JSON.
// errSecItemNotFound -> no sources. errSecInteractionNotAllowed -> before first unlock; use the cache.
```

If expo-secure-store is upgraded, check `query(with:options:requireAuthentication:)` in its
`SecureStoreModule.swift` again: the service suffix and the `Data` account are its implementation details.

Known follow-up: `tokens.ts` still holds some sizes that only Better Everyday uses (`reader`, `player`,
`navBarHeight`, `segmentHeight`, `artSize`, `chatTranscript`, media sizes). They move into app token
extensions once the theme can be extended per app.

Checks: `pnpm --filter @platform/app typecheck`, `lint`, `test` (jest-expo: auth, session, pairing,
telemetry, widget, and the lint rules themselves in `src/theme/lintRules.test.ts`).
