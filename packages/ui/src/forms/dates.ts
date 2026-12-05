/**
 * Pure date and time helpers for the date inputs (DateRow, TimeRow, the calendar). No time zones: a day is
 * the string "YYYY-MM-DD" (a local calendar day), a time of day "HH:MM" (24-hour, local). Day arithmetic
 * runs on UTC midnights, so a daylight-saving change never moves a day. Only `datetime` values (an instant,
 * an ISO string) touch the device's zone, when they are shown or edited in local time.
 *
 * Words (weekday and month names, AM / PM) default to English and can be passed by the app.
 */

/** A local calendar day, "YYYY-MM-DD". */
export type LocalDate = string;
/** A local time of day, "HH:MM" (24-hour). */
export type LocalTime = string;

export const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const WEEKDAYS_LETTER = ["S", "M", "T", "W", "T", "F", "S"] as const;
export const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
export const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

export type DateWords = { weekdays?: readonly string[]; months?: readonly string[] };
export type TimeWords = { am?: string; pm?: string; hour12?: boolean };

const DAY_MS = 86_400_000;
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

export type DateParts = { year: number; month: number; day: number };

/** Days in a month (`month` 1-12). */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** "2026-12-05" -> {2026, 12, 5}; null for anything that is not a real day. */
export function parseDate(value: string | null | undefined): DateParts | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  if (!m) return null;
  const year = +m[1]!;
  const month = +m[2]!;
  const day = +m[3]!;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export const isDate = (value: string | null | undefined): value is LocalDate => parseDate(value) !== null;

export function makeDate(year: number, month: number, day: number): LocalDate {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** The local calendar day of a `Date` (its local fields, not UTC). */
export function toLocalDate(date: Date): LocalDate {
  return makeDate(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/** Local midnight of a day, as a `Date` (for pickers that take a Date). */
export function fromLocalDate(value: LocalDate): Date {
  const p = parseDate(value);
  if (!p) throw new Error(`not a date: ${value}`);
  return new Date(p.year, p.month - 1, p.day);
}

export const todayLocal = (now: Date = new Date()): LocalDate => toLocalDate(now);

const utcOf = (value: LocalDate): number => {
  const p = parseDate(value);
  if (!p) throw new Error(`not a date: ${value}`);
  return Date.UTC(p.year, p.month - 1, p.day);
};
const ofUtc = (ms: number): LocalDate => {
  const d = new Date(ms);
  return makeDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
};

/** The day `n` days after (or before, n < 0) `value`. */
export const addDays = (value: LocalDate, n: number): LocalDate => ofUtc(utcOf(value) + n * DAY_MS);

/** Whole days from `a` to `b` (positive when b is later). */
export const daysBetween = (a: LocalDate, b: LocalDate): number => Math.round((utcOf(b) - utcOf(a)) / DAY_MS);

/** The same day `n` months later, kept inside the month (31 Jan + 1 month = 28 or 29 Feb). */
export function addMonths(value: LocalDate, n: number): LocalDate {
  const p = parseDate(value);
  if (!p) throw new Error(`not a date: ${value}`);
  const index = p.year * 12 + (p.month - 1) + n;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return makeDate(year, month, Math.min(p.day, daysInMonth(year, month)));
}

/** 0 = Sunday ... 6 = Saturday. */
export const weekdayOf = (value: LocalDate): number => new Date(utcOf(value)).getUTCDay();

/** -1, 0 or 1; "YYYY-MM-DD" strings sort as text. */
export const compareDates = (a: LocalDate, b: LocalDate): number => (a < b ? -1 : a > b ? 1 : 0);

/** `value` moved inside [min, max] (either bound optional). */
export function clampDate(value: LocalDate, min?: LocalDate | null, max?: LocalDate | null): LocalDate {
  if (min && value < min) return min;
  if (max && value > max) return max;
  return value;
}

export const inRange = (value: LocalDate, min?: LocalDate | null, max?: LocalDate | null): boolean => (!min || value >= min) && (!max || value <= max);

/**
 * The weeks of a month for a calendar grid: each week is 7 cells, a day or null (before the 1st, after the
 * last). `firstDay` is the weekday the week starts on (0 Sunday, 1 Monday).
 */
export function monthGrid(year: number, month: number, firstDay = 1): (LocalDate | null)[][] {
  const lead = (weekdayOf(makeDate(year, month, 1)) - firstDay + 7) % 7;
  const cells: (LocalDate | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= daysInMonth(year, month); d++) cells.push(makeDate(year, month, d));
  while (cells.length % 7) cells.push(null);
  const weeks: (LocalDate | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** Weekday indexes in display order from `firstDay` ([1,2,3,4,5,6,0] for Monday). */
export const weekdayOrder = (firstDay = 1): number[] => Array.from({ length: 7 }, (_, i) => (firstDay + i) % 7);

/** "Sat 5 Dec 2026". */
export function formatDate(value: LocalDate, words: DateWords = {}): string {
  const p = parseDate(value);
  if (!p) return "";
  const weekdays = words.weekdays ?? WEEKDAYS_SHORT;
  const months = words.months ?? MONTHS_SHORT;
  return `${weekdays[weekdayOf(value)]} ${p.day} ${months[p.month - 1]} ${p.year}`;
}

/** "December 2026" (`month` 1-12). */
export const formatMonth = (year: number, month: number, months: readonly string[] = MONTHS_LONG): string => `${months[month - 1]} ${year}`;

export type TimeParts = { hour: number; minute: number };

/** "07:30" -> {7, 30}; null for anything else. */
export function parseTime(value: string | null | undefined): TimeParts | null {
  const m = /^(\d{2}):(\d{2})$/.exec(value ?? "");
  if (!m) return null;
  const hour = +m[1]!;
  const minute = +m[2]!;
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

export const makeTime = (hour: number, minute: number): LocalTime => `${pad(hour)}:${pad(minute)}`;

/** "07:30" -> "7:30 AM" (or "07:30" with `hour12: false`). */
export function formatTime(value: LocalTime, words: TimeWords = {}): string {
  const t = parseTime(value);
  if (!t) return "";
  if (words.hour12 === false) return makeTime(t.hour, t.minute);
  const h = t.hour % 12 === 0 ? 12 : t.hour % 12;
  return `${h}:${pad(t.minute)} ${t.hour < 12 ? (words.am ?? "AM") : (words.pm ?? "PM")}`;
}

/** Minutes after midnight, and back (wrapping round the day). */
export const minutesOf = (value: LocalTime): number => {
  const t = parseTime(value);
  if (!t) throw new Error(`not a time: ${value}`);
  return t.hour * 60 + t.minute;
};
export const timeOfMinutes = (minutes: number): LocalTime => {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return makeTime(Math.floor(m / 60), m % 60);
};

/** The local time of day of a `Date`, and a Date on a given day at a time (for pickers that take a Date). */
export const toLocalTime = (date: Date): LocalTime => makeTime(date.getHours(), date.getMinutes());
export function dateAtTime(time: LocalTime, day: LocalDate = todayLocal()): Date {
  const t = parseTime(time);
  const d = fromLocalDate(day);
  if (t) d.setHours(t.hour, t.minute, 0, 0);
  return d;
}

/** An instant (any ISO string) as local "YYYY-MM-DDTHH:MM" (the value of an HTML datetime-local input). */
export function toLocalDateTime(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return `${toLocalDate(d)}T${toLocalTime(d)}`;
}

/** Local "YYYY-MM-DDTHH:MM" back to an instant (ISO string, UTC); null when it is not one. */
export function fromLocalDateTime(local: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(local);
  if (!m || !isDate(m[1]) || !parseTime(m[2])) return null;
  return dateAtTime(m[2]!, m[1]!).toISOString();
}

/** "Sat 5 Dec 2026, 7:30 AM" for an instant, in local time. */
export function formatDateTime(iso: string | null | undefined, words: DateWords & TimeWords = {}): string {
  const local = toLocalDateTime(iso);
  if (!local) return "";
  const [day, time] = local.split("T") as [string, string];
  return `${formatDate(day, words)}, ${formatTime(time, words)}`;
}
