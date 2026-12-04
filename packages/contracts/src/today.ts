import { z } from "zod";

/**
 * Today summary (`GET /v1/today`): what one personal app shows on the unified
 * iOS home-screen widget. Every app on the platform serves it; the widget
 * reads each app's server with a `widget` kind token and merges the answers
 * (rings in source order, highlights by priority then time, the first streak).
 * Generic on purpose: an app decides what its rings and highlights mean.
 */

const isoInstant = z.string().datetime({ offset: true });

export const TodayRing = z.object({
  id: z.string().min(1).max(40),
  label: z.string().max(24),
  value: z.number().min(0),
  goal: z.number().positive(),
  /** e.g. "min", "kg", "steps". */
  unit: z.string().max(8),
});
export type TodayRing = z.infer<typeof TodayRing>;

export const TodayStreak = z.object({
  current: z.number().int().min(0),
  countedToday: z.boolean(),
  label: z.string().max(40).optional(),
});
export type TodayStreak = z.infer<typeof TodayStreak>;

export const TodayHighlight = z.object({
  id: z.string().min(1).max(80),
  text: z.string().max(80),
  detail: z.string().max(120).optional(),
  at: isoInstant.optional(),
  /** 0..3, higher shows first. */
  priority: z.number().int().min(0).max(3),
  /** A deep link or path the widget opens, e.g. "myapp://today". */
  link: z.string().max(300).optional(),
});
export type TodayHighlight = z.infer<typeof TodayHighlight>;

export const TodaySummary = z.object({
  v: z.literal(1),
  app: z.object({
    /** Slug, also the widget source's `appId`. */
    id: z.string().regex(/^[a-z][a-z0-9-]*$/).max(40),
    name: z.string().min(1).max(40),
    link: z.string().url().optional(),
  }),
  /** The owner's local date the summary is for. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  generatedAt: isoInstant,
  /** When the widget should fetch again at the latest. */
  refreshAfter: isoInstant.optional(),
  /** One line, e.g. "6 min left". */
  status: z.string().max(60).optional(),
  rings: z.array(TodayRing).max(3),
  streak: TodayStreak.optional(),
  /** Higher priority first. */
  highlights: z.array(TodayHighlight).max(5),
});
export type TodaySummary = z.infer<typeof TodaySummary>;

/** Token kind the widget uses: allowed only `GET /v1/today` (`widgetTokenRestriction` in @platform/api). */
export const WIDGET_TOKEN_KIND = "widget";
/** Code in the token: `<prefix>_wdg_...`. */
export const WIDGET_TOKEN_CODE = "wdg";
/**
 * Keychain service the apps store their widget sources under (expo-secure-store
 * `keychainService`; on iOS secure-store appends `:no-auth`, see
 * @platform/app's README, "Reading widget sources from Swift").
 */
export const WIDGET_KEYCHAIN_SERVICE = "personal.widget.sources";

/** One keychain item per app (account = appId): where the widget fetches that app's summary. */
export const WidgetSource = z.object({
  appId: z.string().regex(/^[a-z][a-z0-9-]*$/).max(40),
  name: z.string().min(1).max(40),
  baseUrl: z.string().url(),
  token: z.string().min(1),
  /** URL scheme that opens the app, e.g. "bettereveryday". */
  scheme: z.string().max(40).optional(),
});
export type WidgetSource = z.infer<typeof WidgetSource>;
