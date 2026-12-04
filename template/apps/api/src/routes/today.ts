import { createTodayRoute } from "@platform/api";
import type { TodaySummary } from "@app/shared";
import { APP_NAME, APP_SLUG } from "../appInfo";
import type { AppEnv } from "../env";

/** The owner's local date (YYYY-MM-DD) in `timeZone`. */
export const localDate = (timeZone: string, at = new Date()): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

/**
 * GET /v1/today: what the home-screen widget shows for this app (`TodaySummary`, @platform/contracts).
 * A stub until the app has something to show: fill `status`, `rings`, `streak` and `highlights` from the
 * app's own data. Widget tokens may call only this route.
 */
export const todayRoutes = createTodayRoute<AppEnv>(async (c) => ({
  v: 1,
  app: { id: APP_SLUG, name: APP_NAME },
  date: localDate(c.env.TIME_ZONE),
  generatedAt: new Date().toISOString(),
  rings: [],
  highlights: [],
}));
