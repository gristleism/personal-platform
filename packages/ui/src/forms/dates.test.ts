import {
  addDays,
  addMonths,
  clampDate,
  daysBetween,
  daysInMonth,
  formatDate,
  formatDateTime,
  formatMonth,
  formatTime,
  fromLocalDate,
  fromLocalDateTime,
  inRange,
  isDate,
  minutesOf,
  monthGrid,
  parseDate,
  parseTime,
  timeOfMinutes,
  toLocalDate,
  toLocalDateTime,
  weekdayOf,
  weekdayOrder,
} from "./dates";

test("parse and validate days", () => {
  expect(parseDate("2026-12-05")).toEqual({ year: 2026, month: 12, day: 5 });
  expect(parseDate("2026-02-29")).toBeNull();
  expect(parseDate("2028-02-29")).toEqual({ year: 2028, month: 2, day: 29 });
  expect(parseDate("2026-13-01")).toBeNull();
  expect(parseDate("5 Dec")).toBeNull();
  expect(parseDate(null)).toBeNull();
  expect(isDate("2026-12-31")).toBe(true);
  expect(daysInMonth(2026, 2)).toBe(28);
  expect(daysInMonth(2024, 2)).toBe(29);
  expect(daysInMonth(2026, 12)).toBe(31);
});

test("local Date round trip uses local fields, not UTC", () => {
  const d = fromLocalDate("2026-03-08");
  expect(d.getFullYear()).toBe(2026);
  expect(d.getMonth()).toBe(2);
  expect(d.getDate()).toBe(8);
  expect(toLocalDate(d)).toBe("2026-03-08");
  expect(toLocalDate(new Date(2026, 11, 31, 23, 59))).toBe("2026-12-31");
});

test("day arithmetic across month, year, leap day and daylight-saving changes", () => {
  expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  // US and EU clock changes: still one day per day.
  expect(addDays("2026-03-07", 1)).toBe("2026-03-08");
  expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
  expect(addDays("2026-10-25", 1)).toBe("2026-10-26");
  expect(addDays("2026-11-01", 7)).toBe("2026-11-08");
  expect(daysBetween("2026-12-05", "2027-03-06")).toBe(91);
  expect(daysBetween("2026-03-01", "2026-04-01")).toBe(31);
  expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
  expect(addMonths("2026-12-05", 1)).toBe("2027-01-05");
  expect(addMonths("2026-01-05", -1)).toBe("2025-12-05");
});

test("weekdays, bounds and the month grid", () => {
  expect(weekdayOf("2026-12-05")).toBe(6);
  expect(weekdayOf("2026-12-06")).toBe(0);
  expect(weekdayOrder(1)).toEqual([1, 2, 3, 4, 5, 6, 0]);
  expect(weekdayOrder(0)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(clampDate("2026-01-01", "2026-02-01")).toBe("2026-02-01");
  expect(clampDate("2026-05-01", null, "2026-04-30")).toBe("2026-04-30");
  expect(inRange("2026-02-01", "2026-02-01", "2026-02-01")).toBe(true);
  expect(inRange("2026-02-02", undefined, "2026-02-01")).toBe(false);
  // December 2026 starts on a Tuesday.
  const sunday = monthGrid(2026, 12, 0);
  expect(sunday[0]).toEqual([null, null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
  expect(sunday).toHaveLength(5);
  const monday = monthGrid(2026, 12, 1);
  expect(monday[0]![0]).toBeNull();
  expect(monday[0]![1]).toBe("2026-12-01");
  expect(monday.flat().filter(Boolean)).toHaveLength(31);
  expect(monday.every((w) => w.length === 7)).toBe(true);
});

test("formatting", () => {
  expect(formatDate("2026-12-05")).toBe("Sat 5 Dec 2026");
  expect(formatDate("2027-03-06")).toBe("Sat 6 Mar 2027");
  expect(formatDate("nope")).toBe("");
  expect(formatDate("2026-12-05", { weekdays: ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"], months: ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"] })).toBe("Sa 5 Dez 2026");
  expect(formatMonth(2026, 12)).toBe("December 2026");
  expect(formatTime("07:30")).toBe("7:30 AM");
  expect(formatTime("00:05")).toBe("12:05 AM");
  expect(formatTime("12:00")).toBe("12:00 PM");
  expect(formatTime("23:45")).toBe("11:45 PM");
  expect(formatTime("07:30", { hour12: false })).toBe("07:30");
});

test("times", () => {
  expect(parseTime("07:30")).toEqual({ hour: 7, minute: 30 });
  expect(parseTime("24:00")).toBeNull();
  expect(parseTime("7:30")).toBeNull();
  expect(minutesOf("01:15")).toBe(75);
  expect(timeOfMinutes(75)).toBe("01:15");
  expect(timeOfMinutes(-15)).toBe("23:45");
  expect(timeOfMinutes(1440 + 30)).toBe("00:30");
});

test("datetime values are instants shown in local time", () => {
  const iso = fromLocalDateTime("2026-12-05T07:30")!;
  expect(new Date(iso).getHours()).toBe(7);
  expect(toLocalDateTime(iso)).toBe("2026-12-05T07:30");
  expect(formatDateTime(iso)).toBe("Sat 5 Dec 2026, 7:30 AM");
  expect(fromLocalDateTime("2026-02-30T07:30")).toBeNull();
  expect(toLocalDateTime("garbage")).toBe("");
});
