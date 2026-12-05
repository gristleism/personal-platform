import { Platform } from "react-native";
import { onSignedIn, onTokenChange } from "../auth/session";
import { getToken } from "../auth/tokenStore";
import { ApiError, fetchWithTimeout, isFixtureMode, resolveBaseUrl } from "../http/client";
import { clearWidgetSource, registerWidgetSource, setWidgetReloader, type RegisterWidgetSourceResult } from "./sources";

/**
 * The whole app side of the home-screen widget in one call: `startWidget(config)` stores the app's
 * widget source once signed in (minting a `widget` token with the device token), removes it once the
 * token is gone, and, in the app that hosts the widget extension, plugs WidgetKit's reload in. iOS
 * only, and nothing in fixture mode.
 */

export type WidgetAppConfig = {
  /** The app's slug: keychain account and `TodaySummary.app.id`. */
  appId: string;
  /** Shown in the widget. */
  name: string;
  /** URL scheme that opens the app, e.g. "myapp://". */
  scheme?: string;
  /** Shared keychain access group "<TEAMID>.<group>" (also in the app's keychain-access-groups entitlement). */
  accessGroup: string;
  /** Name of the minted token. Default "Home widget". */
  tokenName?: string;
  /**
   * WidgetKit's reload, for the app that hosts the widget extension (e.g. `reloadWidgetTimelines` from
   * `@platform/app/widget/reload`). WidgetKit reloads only the calling app's own widgets, so other apps
   * leave it out; the widget then refreshes on its own schedule.
   */
  reloader?: () => void;
};

export type WidgetDeps = {
  platform?: string;
  baseUrl?: string;
  useFixtures?: boolean;
  getToken?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
};

export const WIDGET_TOKEN_NAME = "Home widget";

/** Whether the widget applies here: iOS, outside fixture mode. */
export const widgetActive = (deps: WidgetDeps = {}): boolean =>
  (deps.platform ?? Platform.OS) === "ios" && !(deps.useFixtures ?? isFixtureMode(deps.baseUrl));

/** `POST /v1/auth/tokens {name, kind: "widget"}` with the device token; the new token. */
export async function mintWidgetToken(deps: WidgetDeps = {}, name = WIDGET_TOKEN_NAME): Promise<string> {
  const base = resolveBaseUrl(deps.baseUrl);
  const token = await (deps.getToken ?? getToken)();
  if (!base || !token) throw new ApiError("Not signed in");
  const doFetch = deps.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const res = await fetchWithTimeout(doFetch, `${base}/v1/auth/tokens`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ name, kind: "widget" }),
  });
  const json = (await res.json().catch(() => null)) as { token?: unknown } | null;
  if (res.status !== 201 || typeof json?.token !== "string") throw new ApiError(`POST /v1/auth/tokens: ${res.status}`, res.status);
  return json.token;
}

export type WidgetController = {
  /** Stores the source when there is no usable one (also run by the `onSignedIn` hook). */
  register(): Promise<RegisterWidgetSourceResult>;
  /** Removes the source when no token is stored (also run by the `onTokenChange` hook); true when it did. */
  clearIfSignedOut(): Promise<boolean>;
  /** Unregisters the hooks and the reloader. */
  stop(): void;
};

/**
 * Wires the widget into the session: call once at module load (e.g. next to the app's other session
 * hooks). Outside iOS or in fixture mode the hooks are not registered and the calls do nothing.
 */
export function startWidget(config: WidgetAppConfig, deps: WidgetDeps = {}): WidgetController {
  const register = async (): Promise<RegisterWidgetSourceResult> => {
    if (!widgetActive(deps)) return "unsupported";
    return registerWidgetSource({
      appId: config.appId,
      name: config.name,
      baseUrl: resolveBaseUrl(deps.baseUrl),
      ...(config.scheme ? { scheme: config.scheme } : {}),
      accessGroup: config.accessGroup,
      mintToken: () => mintWidgetToken(deps, config.tokenName),
    });
  };
  const clearIfSignedOut = async (): Promise<boolean> => {
    if (!widgetActive(deps)) return false;
    if (await (deps.getToken ?? getToken)().catch(() => null)) return false;
    await clearWidgetSource(config.appId, config.accessGroup);
    return true;
  };
  const offs: (() => void)[] = [];
  if (widgetActive(deps)) {
    if (config.reloader) {
      const reloader = config.reloader;
      setWidgetReloader(reloader);
      offs.push(() => setWidgetReloader(null));
    }
    offs.push(onTokenChange(() => clearIfSignedOut()));
    offs.push(onSignedIn(() => register()));
  }
  return {
    register,
    clearIfSignedOut,
    stop: () => offs.splice(0).forEach((off) => off()),
  };
}
