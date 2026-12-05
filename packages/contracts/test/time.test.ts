import { describe, expect, it } from "vitest";
import {
  addLocalDays,
  cutDate,
  daysBetweenDates,
  endOfLocalDay,
  isValidTimeZone,
  localDate,
  localParts,
  localTime,
  startOfLocalDay,
  weekdayOf,
  zoneOffsetMs,
  zonedTimeToUtc,
} from "../src/time";

const NY = "America/New_York";
const at = (iso: string) => Date.parse(iso);

describe("local days", () => {
  it("knows zones", () => {
    expect(isValidTimeZone(NY)).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
  });

  it("reads the local date and time at an instant", () => {
    expect(localDate(at("2026-12-05T04:30:00Z"), NY)).toBe("2026-12-04");
    expect(localDate(new Date("2026-12-05T05:00:00Z"), NY)).toBe("2026-12-05");
    expect(localParts(at("2026-07-01T03:59:59Z"), NY)).toEqual({ date: "2026-06-30", hour: 23, minute: 59, second: 59 });
    expect(localTime(at("2026-12-05T17:05:00Z"), NY)).toBe("12:05");
    expect(localParts(at("2026-12-05T05:00:00Z"), NY).hour).toBe(0);
  });

  it("knows the zone's offset in winter and summer", () => {
    expect(zoneOffsetMs(at("2026-01-15T12:00:00Z"), NY)).toBe(-5 * 3_600_000);
    expect(zoneOffsetMs(at("2026-07-15T12:00:00Z"), NY)).toBe(-4 * 3_600_000);
  });

  it("turns local wall times into instants across DST changes", () => {
    expect(new Date(zonedTimeToUtc("2026-01-15", "08:00", NY)).toISOString()).toBe("2026-01-15T13:00:00.000Z");
    expect(new Date(zonedTimeToUtc("2026-07-15", "08:00", NY)).toISOString()).toBe("2026-07-15T12:00:00.000Z");
    // Spring forward (2026-03-08, 2 AM -> 3 AM): the day starts at EST, 9 AM is EDT.
    expect(new Date(zonedTimeToUtc("2026-03-08", "00:00", NY)).toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(new Date(zonedTimeToUtc("2026-03-08", "09:00", NY)).toISOString()).toBe("2026-03-08T13:00:00.000Z");
    // 2:30 does not exist that day: one hour early (1:30 EST).
    expect(new Date(zonedTimeToUtc("2026-03-08", "02:30", NY)).toISOString()).toBe("2026-03-08T06:30:00.000Z");
    // 1:30 happens twice on 2026-11-01: the first (EDT) one.
    expect(new Date(zonedTimeToUtc("2026-11-01", "01:30", NY)).toISOString()).toBe("2026-11-01T05:30:00.000Z");
    // Fall back (2026-11-01): 9 AM is EST again.
    expect(new Date(zonedTimeToUtc("2026-11-01", "09:00", NY)).toISOString()).toBe("2026-11-01T14:00:00.000Z");
  });

  it("does calendar arithmetic on dates", () => {
    expect(addLocalDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addLocalDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetweenDates("2026-03-07", "2026-03-09")).toBe(2);
    expect(daysBetweenDates("2026-03-09", "2026-03-07")).toBe(-2);
    expect(weekdayOf("2026-12-05")).toBe(6);
    expect(weekdayOf("2026-12-06")).toBe(0);
  });

  it("bounds a local day", () => {
    expect(startOfLocalDay("2026-12-05", NY)).toBe("2026-12-05T05:00:00.000Z");
    expect(endOfLocalDay("2026-12-05", NY)).toBe("2026-12-06T04:59:59.999Z");
    // The spring-forward day is 23 hours long.
    expect(Date.parse(endOfLocalDay("2026-03-08", NY)) + 1 - Date.parse(startOfLocalDay("2026-03-08", NY))).toBe(23 * 3_600_000);
  });

  it("cuts days at an hour", () => {
    expect(cutDate(at("2026-12-05T07:59:00Z"), NY, 3)).toBe("2026-12-04");
    expect(cutDate(at("2026-12-05T08:00:00Z"), NY, 3)).toBe("2026-12-05");
  });
});
