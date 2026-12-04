/**
 * Web-only test hooks (query parameters) the platform itself reads, so
 * Playwright, perf and screenshot scripts can drive any app. They do nothing
 * on native. Apps add their own on top with `webQueryParam`.
 *
 *   ?theme=dark|light   force a colour scheme instead of following the system (ThemeProvider)
 *   ?signin=1           show the sign-in screen (the app decides where; see `signInForced`)
 *   ?apple=1            with ?signin=1: lay the sign-in screen out as it is when Sign in with Apple is
 *                       available (Apple first, code behind "Use a code instead"), with a plain
 *                       stand-in for Apple's native button; pressing it shows "Could not reach the
 *                       server" without any request
 */
import { webQueryParam } from "@platform/ui/web";

export { forcedScheme, webQueryParam } from "@platform/ui/web";

/** `?signin=1` (web only): show the sign-in screen even in fixture mode. */
export const signInForced = (): boolean => webQueryParam("signin") === "1";

/** `?apple=1` (web only, with `?signin=1`): Apple-first sign-in layout with a stand-in button. */
export const appleStandIn = (): boolean => webQueryParam("apple") === "1";
