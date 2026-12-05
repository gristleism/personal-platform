import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { WIDGET_KEYCHAIN_SERVICE, WidgetSource } from "@platform/contracts";

/**
 * The unified iOS home-screen widget reads every personal app's `GET /v1/today`.
 * Each app tells it where to look by storing one `WidgetSource` keychain item
 * (service `personal.widget.sources`, account = app id) in the access group the
 * apps and the widget extension share. iOS only; a no-op elsewhere (web too).
 * How the item is laid out for the Swift reader: README, "Reading widget sources from Swift".
 */

export type RegisterWidgetSourceOptions = {
  /** The app's slug, also the keychain account and `TodaySummary.app.id`. */
  appId: string;
  name: string;
  /** The app's API, e.g. its production URL. */
  baseUrl: string;
  /** URL scheme that opens the app. */
  scheme?: string;
  /** Mints a `widget` kind token (the app's `POST /v1/auth/tokens {name: "Home widget", kind: "widget"}`). */
  mintToken: () => Promise<string>;
  /** Shared keychain access group, e.g. "<TEAMID>.net.example.shared" (the app's keychain-access-groups entitlement). */
  accessGroup: string;
};

/**
 * stored: a token was minted and the item written; kept: an item for this app and base url
 * already existed; unsupported: not iOS; failed: minting or the keychain threw (logged).
 */
export type RegisterWidgetSourceResult = "stored" | "kept" | "unsupported" | "failed";

const storeOptions = (accessGroup: string): SecureStore.SecureStoreOptions => ({
  keychainService: WIDGET_KEYCHAIN_SERVICE,
  accessGroup,
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
});

const isIos = () => Platform.OS === "ios";

/** The app's stored source, or null (none, unreadable, or not iOS). */
export async function readWidgetSource(appId: string, accessGroup: string): Promise<WidgetSource | null> {
  if (!isIos()) return null;
  try {
    const raw = await SecureStore.getItemAsync(appId, storeOptions(accessGroup));
    if (!raw) return null;
    const parsed = WidgetSource.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Makes sure the widget can read this app: when there is no usable item for
 * `appId` with this `baseUrl`, mints a widget token and stores the source, then
 * asks the widget to reload. Call it once signed in (e.g. from `onSignedIn`).
 */
export async function registerWidgetSource(options: RegisterWidgetSourceOptions): Promise<RegisterWidgetSourceResult> {
  if (!isIos()) return "unsupported";
  const { appId, name, baseUrl, scheme, mintToken, accessGroup } = options;
  try {
    const existing = await readWidgetSource(appId, accessGroup);
    if (existing && existing.baseUrl === baseUrl) return "kept";
    const token = await mintToken();
    const source = WidgetSource.parse({ appId, name, baseUrl, token, ...(scheme ? { scheme } : {}) });
    await SecureStore.setItemAsync(appId, JSON.stringify(source), storeOptions(accessGroup));
    reloadWidgets();
    return "stored";
  } catch (e) {
    console.warn(JSON.stringify({ msg: "widget_source_failed", appId, error: String(e) }));
    return "failed";
  }
}

/**
 * Removes the app's item (call on sign-out) and asks the widget to reload. The
 * token itself stays valid on the server until revoked there.
 */
export async function clearWidgetSource(appId: string, accessGroup: string): Promise<void> {
  if (!isIos()) return;
  try {
    await SecureStore.deleteItemAsync(appId, storeOptions(accessGroup));
  } catch {
    /* nothing to clear */
  }
  reloadWidgets();
}

/** Throttle window of `reloadWidgets`. */
export const WIDGET_RELOAD_THROTTLE_MS = 30_000;

let reloader: (() => void) | null = null;
let lastReload = -Infinity;
let trailing: ReturnType<typeof setTimeout> | null = null;
let now: () => number = () => Date.now();

/** Plugs in WidgetKit's reload (e.g. a native module's `reloadAllTimelines`); null unplugs it. */
export function setWidgetReloader(fn: (() => void) | null): void {
  reloader = fn;
}

function runReload() {
  lastReload = now();
  try {
    reloader?.();
  } catch {
    /* a failed reload is not the app's problem */
  }
}

/**
 * Asks the widget to reload, at most once per 30 s: the first call runs at
 * once, calls inside the window collapse into one at its end. No-op without a
 * reloader.
 */
export function reloadWidgets(): void {
  if (!reloader) return;
  const wait = lastReload + WIDGET_RELOAD_THROTTLE_MS - now();
  if (wait <= 0) {
    runReload();
    return;
  }
  if (trailing) return;
  trailing = setTimeout(() => {
    trailing = null;
    runReload();
  }, wait);
}

/** Tests: forget the throttle state and the reloader, optionally with a clock. */
export function _resetWidgetReload(clock?: () => number): void {
  if (trailing) clearTimeout(trailing);
  trailing = null;
  lastReload = -Infinity;
  reloader = null;
  now = clock ?? (() => Date.now());
}
