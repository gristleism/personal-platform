# @platform/app

The Expo / React Native kit shared by the personal apps (auth, http, errors, telemetry, lifecycle, widget; the theme and components are `@platform/ui`) (Expo SDK 58, React Native 0.88, React 19.3; all
peer dependencies). No product code. Subpath exports:

| import | what |
| --- | --- |
| `@platform/app` | everything below, plus `configurePlatformApp({storageKeys, globals})` (call once at start, first import of the root layout) |
| `@platform/app/theme`, `/theme/tokens`, `/theme/preference`, `/primitives`, `/storage`, `/eslint` | moved to `@platform/ui` (`packages/ui/README.md`); these paths re-export it with the same names so apps update without changing imports. New code imports `@platform/ui`. |
| `@platform/app/auth` | token store, session (`useSession`, `initSession`, `signIn`, `signOut`, `onSignedIn`, `onTokenChange`), Sign in with Apple, device pairing controller |
| `@platform/app/auth/SignInScreen` | the sign-in screen (Apple first on iOS, pairing code, pasted token); the app passes its words and a token-check path |
| `@platform/app/http` | base url (`EXPO_PUBLIC_API_URL`), fixture mode (`EXPO_PUBLIC_USE_FIXTURES=1` or no url), `ApiError`, `postJson`, `createHttp`, 401 -> `notifyUnauthorized` (signs out) |
| `@platform/app/errors` | `reportError`, `installGlobalErrorHandlers` (`POST /v1/errors`) |
| `@platform/app/telemetry` | `mark`, `flush` (`POST /v1/telemetry`) |
| `@platform/app/lifecycle` | `onForeground` |
| `@platform/app/outbox` | `createOutbox({name, path, toBody?, bodyKey?, revive?, rejectedCount?, ...})`: an offline-safe send queue (records with an `id`, persisted under `<name>_queue`, batched posts with the device token, timer + foreground flushes, backoff 10 s doubling to 10 min with Retry-After, 401 pauses until the token changes, 400/413 split down to the bad record, drops as telemetry `<name>_dropped`, nothing in fixture mode); returns `{enqueue, flush, start, stop, pending, configure, reset}` |
| `@platform/app/data` | `createChangeBus<C>()` (`on`, `emit`: the API client emits after a write), `useLoad(load, key?, subscribe?)` (loads on mount, on a new key and on every notice, keeps the last data, newest answer wins; `{data, error, reload}`), `usePoll(active, reload, ms = 5000)` (pass `active && useIsFocused()` from expo-router) |
| `@platform/app/notifications` | `createLocalReminders({tag, showInForeground?})`: local reminders with expo-notifications (an optional peer, required lazily; web = no-op): `permission`, `request`, `requestOnce`, `setCategory(id, actions)`, `replace(plan, {cancel: "tagged" \| "all"})` (cancels the app's reminders by `data.tag`, or every one, and schedules DATE triggers), `cancel`, `onOpened(cb)` (the launching reminder and every later one, each once, ours only) |
| `@platform/app/RootError` | `RootErrorBoundary({error, retry, message?})` (in its own ThemeProvider) and `RootErrorScreen`: the root error boundary's screen (`testID` `root-error`, `root-error-retry`), reported once as where "root". `src/app/_layout.tsx`: `export function ErrorBoundary(props) { return <RootErrorBoundary {...props} />; }` |
| `@platform/app/testHooks` | web-only hooks: `?theme=dark\|light`, `?signin=1`, `?apple=1`, `webQueryParam` |
| `@platform/app/widget` | the unified iOS home-screen widget's sources: `registerWidgetSource({appId, name, baseUrl, scheme?, mintToken, accessGroup})` (iOS only: when no usable item exists, mints a `widget` token and stores the `WidgetSource` JSON in the shared keychain group), `readWidgetSource`, `clearWidgetSource(appId, accessGroup)` (sign-out), `setWidgetReloader(fn)` + `reloadWidgets()` (WidgetKit reload, at most once per 30 s, trailing call kept); `startWidget({appId, name, scheme?, accessGroup, tokenName?, reloader?})` wires all of it into the session (see below), `mintWidgetToken`, `widgetActive` |
| `@platform/app/widget/reload` | `reloadWidgetTimelines({loadModule})`: WidgetKit reload through `@bacons/apple-targets`; only for the app hosting the extension, which installs that package and passes `() => require("@bacons/apple-targets")` (resolved from the app's folder) |

## Home-screen widget

One SwiftUI WidgetKit extension (hosted by one app) shows every app's `GET /v1/today` (`TodaySummary`,
`@platform/contracts`). Each app, once signed in on iOS, calls `registerWidgetSource` with a `mintToken`
that posts `POST /v1/auth/tokens {name: "Home widget", kind: "widget"}` with its device token, and the
app's shared access group (`<TEAMID>.<group>`, which must be in the app's and the widget's
`keychain-access-groups` entitlement). On sign-out it calls `clearWidgetSource` (and may revoke the token).
After a change the widget should show, it calls `reloadWidgets()`; the app plugs WidgetKit's
`reloadAllTimelines` in with `setWidgetReloader` (no reloader = no-op). Web and Android: every call is a no-op.

Most apps need one call, at module load next to their other session hooks:

```ts
import { startWidget } from "@platform/app/widget";
import { reloadWidgetTimelines } from "@platform/app/widget/reload"; // only in the app hosting the extension

startWidget({
  appId: "demo-app",               // also TodaySummary.app.id
  name: "Demo App",
  scheme: "demoapp://",
  accessGroup: "TEAMID.net.example.shared",
  // Hosting app only (WidgetKit reloads the caller's own widgets); the require resolves from the app.
  reloader: () => void reloadWidgetTimelines({ loadModule: () => require("@bacons/apple-targets") }),
});
```

It registers an `onSignedIn` hook (store the source, minting a token when none is stored for this base
url) and an `onTokenChange` hook (remove the source once the token is gone). iOS only, nothing in fixture
mode. The app's own `app.json` lists its own keychain group first and the shared group second
(`ios.entitlements["keychain-access-groups"]`), so items saved without a group (the API token) stay out of
the shared one.

### The widget extension (`ios-widget/`)

The Swift source of the "Today" widget is `ios-widget/` here (`TodayData.swift`: sources, fetch, cache,
merge; `TodayViews.swift`: every visual value; `TodayWidget.swift`: provider and bundle). One app hosts it
with `@bacons/apple-targets`: its `apps/mobile/targets/widget/` holds its own `expo-target.config.js`
(bundle id, `keychain-access-groups` = the shared group) and `Info.plist`, and the three Swift files as
relative symlinks into its vendored copy (`../../../../platform/packages/app/ios-widget/<file>`), so a
`platform:update` brings widget changes. The `Info.plist` names the hosting app:

| key | value |
| --- | --- |
| `PlatformWidgetAccessGroup` | the shared group, `<TEAMID>.<group>` (required: without it no source is read) |
| `PlatformWidgetFirstAppId` | the source listed first (usually the host's app id) |
| `PlatformWidgetHostName` | the host's name in "Open <name> to set up" |
| `PlatformWidgetHostLink` | URL that opens the host when no source has a link |

Swift cannot be compiled on Linux: build it in Xcode or EAS after changing it.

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

Checks: `pnpm --filter @platform/app typecheck`, `lint`, `test` (jest-expo: auth, session, pairing,
telemetry, widget, outbox, data, notifications, RootError). The theme, components and lint rules are tested in `@platform/ui`.
