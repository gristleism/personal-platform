/**
 * Local calendar days in an IANA time zone, for every side of an app (Worker, phone, Node worker).
 * A "day" (a check-off date, a batch's forDate, a daily cap) is a calendar date YYYY-MM-DD in the
 * owner's zone; instants are stored in UTC. No dependencies: `Intl.DateTimeFormat` only.
 */

const formats = new Map<string, Intl.DateTimeFormat>();
function format(timeZone: string): Intl.DateTimeFormat {
  let f = formats.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formats.set(timeZone, f);
  }
  return f;
}

const instant = (at: number | Date): number => (typeof at === "number" ? at : at.getTime());

/** Whether `timeZone` is an IANA zone this runtime knows. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    format(timeZone);
    return true;
  } catch {
    return false;
  }
}

export type LocalParts = { date: string; hour: number; minute: number; second: number };

/** Local date (YYYY-MM-DD), hour, minute and second in `timeZone` at instant `at`. */
export function localParts(at: number | Date, timeZone: string): LocalParts {
  const p = Object.fromEntries(format(timeZone).formatToParts(new Date(instant(at))).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, minute: Number(p.minute), second: Number(p.second) };
}

/** Local date (YYYY-MM-DD) in `timeZone` at instant `at` (default now). */
export const localDate = (at: number | Date, timeZone: string): string => localParts(at, timeZone).date;

/** Local time (HH:MM) in `timeZone` at instant `at`. */
export function localTime(at: number | Date, timeZone: string): string {
  const { hour, minute } = localParts(at, timeZone);
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Offset of `timeZone` from UTC at instant `ms`, in ms (local minus UTC; New York in winter: -5 h). */
export function zoneOffsetMs(ms: number, timeZone: string): number {
  const p = Object.fromEntries(format(timeZone).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * The UTC instant (ms) of local wall time `date` (YYYY-MM-DD) + `time` (HH:MM) in
 * `timeZone`. Correct across a DST change. A wall time skipped by a spring-forward jump (2:30 on the
 * day clocks go from 2:00 to 3:00) comes out one hour early (1:30); a repeated one (fall back) comes out
 * as its first occurrence (EDT). Both apps relied on exactly this before it moved here.
 */
export function zonedTimeToUtc(date: string, time: string, timeZone: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = time.split(":").map(Number) as [number, number];
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let t = wall - zoneOffsetMs(wall, timeZone);
  // Once more with the offset at the guessed instant.
  t = wall - zoneOffsetMs(t, timeZone);
  return t;
}

/** `date` (YYYY-MM-DD) plus `n` calendar days. */
export function addLocalDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Whole calendar days from `from` to `to` (both YYYY-MM-DD; negative when `to` is earlier). */
export function daysBetweenDates(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Day of the week of `date` (YYYY-MM-DD): 0 = Sunday ... 6 = Saturday. */
export const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

/** First instant of local `date` (UTC ISO). */
export const startOfLocalDay = (date: string, timeZone: string): string => new Date(zonedTimeToUtc(date, "00:00", timeZone)).toISOString();

/** Last millisecond of local `date` (UTC ISO): the "by the end of the day" bound. */
export const endOfLocalDay = (date: string, timeZone: string): string =>
  new Date(zonedTimeToUtc(addLocalDays(date, 1), "00:00", timeZone) - 1).toISOString();

/**
 * The local date a day "belongs" to when days end at `cutHour` (e.g. 3 = a habit day runs 3 AM to
 * 3 AM): before the cut it is still the previous date.
 */
export function cutDate(at: number | Date, timeZone: string, cutHour: number): string {
  const p = localParts(at, timeZone);
  return p.hour < cutHour ? addLocalDays(p.date, -1) : p.date;
}
