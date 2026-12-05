import { createElement, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { useStyles, useUnitTheme, type UnitTheme } from "../theme";
import { Stepper } from "./controls";
import { nativeDatePicker } from "./datePicker";
import {
  addMonths,
  fromLocalDate,
  fromLocalDateTime,
  formatDate,
  formatDateTime,
  formatMonth,
  formatTime,
  inRange,
  isDate,
  makeDate,
  makeTime,
  MONTHS_LONG,
  parseDate,
  parseTime,
  toLocalDate,
  toLocalDateTime,
  toLocalTime,
  todayLocal,
  dateAtTime,
  weekdayOrder,
  monthGrid,
  WEEKDAYS_LETTER,
  type DateWords,
  type LocalDate,
  type LocalTime,
  type TimeWords,
} from "./dates";
import { FormRow, FormRowPanel } from "./rows";

/**
 * Dates and times, never typed as text. `DateRow` / `TimeRow` show the value in a row ("Starts  Sat 5 Dec
 * 2026 ›"); tapping opens the picker under the row: the native iOS picker when the app installed one
 * (./datePicker), else the library's calendar (dates) and hour / minute steppers (times). On web the row
 * holds the browser's own `<input type="date">` / `datetime-local` / `time`. `DateField` is the picker alone.
 *
 * Values: mode "date" a local day "YYYY-MM-DD"; "datetime" an instant as an ISO string (shown and edited in
 * local time); `TimeRow` a local "HH:MM". Bounds (`minimumDate`, `maximumDate`) are local days.
 */

export type DateMode = "date" | "datetime" | "time";

const makeStyles = (u: UnitTheme) => ({
  calendar: { borderWidth: u.hairline, borderColor: u.line, borderRadius: u.radius, padding: u.space.sm, gap: u.space.xs },
  calHead: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "space-between" as const, paddingLeft: u.space.sm },
  calTitle: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  calNav: { flexDirection: "row" as const },
  navButton: { minWidth: u.touch, minHeight: u.touch, alignItems: "center" as const, justifyContent: "center" as const },
  navText: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  week: { flexDirection: "row" as const },
  cell: { flex: 1, minHeight: u.touch, alignItems: "center" as const, justifyContent: "center" as const, borderRadius: u.radius },
  cellOn: { backgroundColor: u.fg },
  letter: { ...u.fonts.regular, ...u.type.sm, color: u.muted, textAlign: "center" as const },
  dayText: { ...u.fonts.regular, ...u.type.md, color: u.fg, fontVariant: ["tabular-nums" as const] },
  dayToday: { textDecorationLine: "underline" as const },
  dayTextOn: { color: u.bg },
  dayOff: { color: u.muted, opacity: u.disabledOpacity },
  times: { flexDirection: "row" as const, flexWrap: "wrap" as const, alignItems: "center" as const, justifyContent: "flex-end" as const, gap: u.space.sm },
  field: { gap: u.space.sm },
  disabled: { opacity: u.disabledOpacity },
  pressed: { opacity: u.pressedOpacity },
});

/** True when the surface under a component is dark (paper in dark mode, or the inverted surface in light). */
const darkSurface = (u: UnitTheme) => (u.scheme === "dark") !== (u.surface === "turn");

/**
 * One month as a grid of days (the fallback picker, and a calendar of its own): a title with previous / next,
 * weekday letters, the days; the chosen day inverted, today underlined, days outside the bounds disabled.
 * Ids: `${testID}-prev`, `-next`, `-title`, `-day-YYYY-MM-DD`.
 */
export function CalendarMonth({
  value,
  onChange,
  minimumDate,
  maximumDate,
  firstDay = 1,
  letters = WEEKDAYS_LETTER,
  months = MONTHS_LONG,
  words,
  prevLabel = "Previous month",
  nextLabel = "Next month",
  today = todayLocal(),
  testID,
}: {
  value: LocalDate | null;
  onChange: (day: LocalDate) => void;
  minimumDate?: LocalDate;
  maximumDate?: LocalDate;
  firstDay?: number;
  /** Weekday letters, indexed from Sunday. */
  letters?: readonly string[];
  /** Month names for the title. */
  months?: readonly string[];
  /** Words for each day's spoken name. */
  words?: DateWords;
  prevLabel?: string;
  nextLabel?: string;
  today?: LocalDate;
  testID?: string;
}) {
  const s = useStyles(makeStyles);
  const start = value && isDate(value) ? value : today;
  const [shown, setShown] = useState(() => {
    const p = parseDate(start)!;
    return makeDate(p.year, p.month, 1);
  });
  const p = parseDate(shown)!;
  // `shown` is the 1st of the month on screen; compare months as "YYYY-MM".
  const canPrev = !minimumDate || addMonths(shown, -1).slice(0, 7) >= minimumDate.slice(0, 7);
  const canNext = !maximumDate || addMonths(shown, 1).slice(0, 7) <= maximumDate.slice(0, 7);
  const id = (part: string) => (testID ? `${testID}-${part}` : undefined);
  const nav = (dir: -1 | 1) => {
    const can = dir < 0 ? canPrev : canNext;
    return (
      <Pressable
        testID={id(dir < 0 ? "prev" : "next")}
        onPress={() => setShown(addMonths(shown, dir))}
        disabled={!can}
        accessibilityRole="button"
        accessibilityLabel={dir < 0 ? prevLabel : nextLabel}
        accessibilityState={{ disabled: !can }}
        style={({ pressed }) => [s.navButton, !can && s.disabled, pressed && s.pressed]}
      >
        <Text style={s.navText}>{dir < 0 ? "‹" : "›"}</Text>
      </Pressable>
    );
  };
  return (
    <View style={s.calendar} testID={testID}>
      <View style={s.calHead}>
        <Text style={s.calTitle} testID={id("title")} accessibilityRole="header" accessibilityLiveRegion="polite">
          {formatMonth(p.year, p.month, months)}
        </Text>
        <View style={s.calNav}>
          {nav(-1)}
          {nav(1)}
        </View>
      </View>
      <View style={s.week} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {weekdayOrder(firstDay).map((d) => (
          <Text key={d} style={[s.cell, s.letter]}>
            {letters[d]}
          </Text>
        ))}
      </View>
      {monthGrid(p.year, p.month, firstDay).map((week, w) => (
        <View style={s.week} key={w}>
          {week.map((day, i) => {
            if (!day) return <View key={i} style={s.cell} />;
            const on = day === value;
            const ok = inRange(day, minimumDate, maximumDate);
            return (
              <Pressable
                key={day}
                testID={id(`day-${day}`)}
                onPress={() => onChange(day)}
                disabled={!ok}
                accessibilityRole="button"
                accessibilityLabel={formatDate(day, words)}
                accessibilityState={{ selected: on, disabled: !ok }}
                style={({ pressed }) => [s.cell, on && s.cellOn, pressed && s.pressed]}
              >
                <Text style={[s.dayText, day === today && s.dayToday, on && s.dayTextOn, !ok && s.dayOff]}>{parseDate(day)!.day}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

/** Hour and minute steppers (the fallback time picker). Ids: `${testID}-hour`, `${testID}-minute`. */
function TimeSteppers({
  value,
  onChange,
  minuteStep,
  hourLabel,
  minuteLabel,
  testID,
}: {
  value: LocalTime;
  onChange: (t: LocalTime) => void;
  minuteStep: number;
  hourLabel: string;
  minuteLabel: string;
  testID?: string;
}) {
  const s = useStyles(makeStyles);
  const t = parseTime(value) ?? { hour: 9, minute: 0 };
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    <View style={s.times}>
      <Stepper value={t.hour} min={0} max={23} format={pad} onChange={(h) => onChange(makeTime(h, t.minute))} accessibilityLabel={hourLabel} testID={testID ? `${testID}-hour` : undefined} />
      <Stepper
        value={t.minute}
        min={0}
        max={59}
        step={minuteStep}
        format={pad}
        onChange={(m) => onChange(makeTime(t.hour, m))}
        accessibilityLabel={minuteLabel}
        testID={testID ? `${testID}-minute` : undefined}
      />
    </View>
  );
}

/** The browser's own input (React Native Web renders it as a DOM element), styled from the theme. */
function WebInput({ mode, value, onChange, minimumDate, maximumDate, accessibilityLabel, testID }: DateFieldProps) {
  const u = useUnitTheme();
  const type = mode === "date" ? "date" : mode === "time" ? "time" : "datetime-local";
  const shown = !value ? "" : mode === "datetime" ? toLocalDateTime(value) : value;
  const bound = (d?: LocalDate) => (d ? (mode === "datetime" ? `${d}T00:00` : d) : undefined);
  return createElement("input", {
    type,
    value: shown,
    min: mode === "time" ? undefined : bound(minimumDate),
    max: mode === "time" ? undefined : bound(maximumDate),
    "aria-label": accessibilityLabel,
    "data-testid": testID,
    onChange: (e: { target: { value: string } }) => {
      const v = e.target.value;
      if (!v) return;
      if (mode === "date" && isDate(v)) onChange(v);
      else if (mode === "time" && parseTime(v.slice(0, 5))) onChange(v.slice(0, 5));
      else if (mode === "datetime") {
        const iso = fromLocalDateTime(v);
        if (iso) onChange(iso);
      }
    },
    style: {
      ...u.fonts.regular,
      fontSize: u.type.md.fontSize,
      color: u.fg,
      backgroundColor: u.bg,
      border: `${u.hairline}px solid ${u.line}`,
      borderRadius: u.radius,
      minHeight: u.touch,
      boxSizing: "border-box",
      padding: `0 ${u.space.md}px`,
      colorScheme: darkSurface(u) ? "dark" : "light",
      fontVariantNumeric: "tabular-nums",
    },
  });
}

export type DateFieldProps = {
  mode: DateMode;
  /** "YYYY-MM-DD" (date), an ISO instant (datetime) or "HH:MM" (time); null when not set. */
  value: string | null;
  onChange: (next: string) => void;
  minimumDate?: LocalDate;
  maximumDate?: LocalDate;
  accessibilityLabel: string;
  /** First day of the fallback calendar's week (0 Sunday, 1 Monday). */
  firstDay?: number;
  /** Minutes between choices in the time pickers. */
  minuteStep?: 1 | 5 | 10 | 15 | 30;
  /** A datetime's time when a day is picked before any time (default "09:00"). */
  defaultTime?: LocalTime;
  words?: DateWords & { hour?: string; minute?: string; prevMonth?: string; nextMonth?: string };
  testID?: string;
};

/**
 * The picker alone, always open: the browser's input on web, the native iOS picker when installed (inline
 * calendar for dates, wheels for a time), else the library's calendar and steppers. Ids: `testID` on the web
 * input or native picker; the fallback's `${testID}-calendar` and `${testID}-time`.
 */
export function DateField(props: DateFieldProps) {
  const { mode, value, onChange, minimumDate, maximumDate, firstDay, minuteStep = 5, defaultTime = "09:00", words, testID } = props;
  const s = useStyles(makeStyles);
  const u = useUnitTheme();
  if (Platform.OS === "web") return <WebInput {...props} />;
  const Native = Platform.OS === "ios" ? nativeDatePicker() : null;
  const day = !value ? null : mode === "date" ? value : mode === "datetime" ? toLocalDateTime(value).slice(0, 10) || null : null;
  const time = !value ? null : mode === "time" ? value : mode === "datetime" ? toLocalDateTime(value).slice(11, 16) || null : null;
  if (Native) {
    const now = new Date();
    const asDate = mode === "date" ? (day ? fromLocalDate(day) : now) : mode === "time" ? (time ? dateAtTime(time) : now) : value ? new Date(value) : now;
    // The picker the app configured (a module-level value, not a component made here).
    return createElement(Native, {
      testID,
      value: asDate,
      mode,
      display: mode === "time" ? "spinner" : "inline",
      minimumDate: minimumDate ? fromLocalDate(minimumDate) : undefined,
      maximumDate: maximumDate ? fromLocalDate(maximumDate) : undefined,
      themeVariant: darkSurface(u) ? "dark" : "light",
      textColor: u.fg,
      accentColor: u.fg,
      minuteInterval: minuteStep,
      onChange: (event, picked) => {
        if (!picked || event.type === "dismissed") return;
        onChange(mode === "date" ? toLocalDate(picked) : mode === "time" ? toLocalTime(picked) : picked.toISOString());
      },
    });
  }
  const join = (d: LocalDate, t: LocalTime) => dateAtTime(t, d).toISOString();
  return (
    <View style={s.field}>
      {mode !== "time" ? (
        <CalendarMonth
          value={day}
          onChange={(d) => onChange(mode === "date" ? d : join(d, time ?? defaultTime))}
          minimumDate={minimumDate}
          maximumDate={maximumDate}
          firstDay={firstDay}
          words={words}
          prevLabel={words?.prevMonth}
          nextLabel={words?.nextMonth}
          testID={testID ? `${testID}-calendar` : undefined}
        />
      ) : null}
      {mode !== "date" ? (
        <TimeSteppers
          value={time ?? defaultTime}
          onChange={(t) => onChange(mode === "time" ? t : join(day ?? todayLocal(), t))}
          minuteStep={minuteStep}
          hourLabel={words?.hour ?? "Hour"}
          minuteLabel={words?.minute ?? "Minute"}
          testID={testID ? `${testID}-time` : undefined}
        />
      ) : null}
    </View>
  );
}

/**
 * A row with a date ("Starts  Sat 5 Dec 2026 ›") that opens the picker under it (native), or holds the
 * browser's date input (web). The row is `testID`, the picker `${testID}-picker`.
 */
export function DateRow({
  label,
  value,
  onChange,
  mode = "date",
  minimumDate,
  maximumDate,
  placeholder = "",
  firstDay,
  minuteStep,
  words,
  defaultOpen = false,
  disabled,
  testID,
}: {
  label: string;
  value: string | null;
  onChange: (next: string) => void;
  mode?: "date" | "datetime";
  minimumDate?: LocalDate;
  maximumDate?: LocalDate;
  /** Shown when there is no date. */
  placeholder?: string;
  firstDay?: number;
  minuteStep?: DateFieldProps["minuteStep"];
  words?: DateFieldProps["words"] & TimeWords;
  defaultOpen?: boolean;
  disabled?: boolean;
  testID: string;
}) {
  const shown = !value ? placeholder : mode === "date" ? formatDate(value, words) : formatDateTime(value, words);
  return (
    <PickerRow
      label={label}
      shown={shown}
      field={{ mode, value, onChange, minimumDate, maximumDate, firstDay, minuteStep, words, accessibilityLabel: label, testID: `${testID}-picker` }}
      defaultOpen={defaultOpen}
      disabled={disabled}
      testID={testID}
    />
  );
}

/** A row with a local time of day ("Morning  7:30 AM ›"), "HH:MM". Same behaviour as DateRow. */
export function TimeRow({
  label,
  value,
  onChange,
  placeholder = "",
  minuteStep,
  words,
  defaultOpen = false,
  disabled,
  testID,
}: {
  label: string;
  value: LocalTime | null;
  onChange: (next: LocalTime) => void;
  placeholder?: string;
  minuteStep?: DateFieldProps["minuteStep"];
  words?: TimeWords & { hour?: string; minute?: string };
  defaultOpen?: boolean;
  disabled?: boolean;
  testID: string;
}) {
  const shown = value ? formatTime(value, words) : placeholder;
  return (
    <PickerRow
      label={label}
      shown={shown}
      field={{ mode: "time", value, onChange, minuteStep, words, accessibilityLabel: label, testID: `${testID}-picker` }}
      defaultOpen={defaultOpen}
      disabled={disabled}
      testID={testID}
    />
  );
}

function PickerRow({ label, shown, field, defaultOpen, disabled, testID }: { label: string; shown: string; field: DateFieldProps; defaultOpen: boolean; disabled?: boolean; testID: string }) {
  const [open, setOpen] = useState(defaultOpen);
  if (Platform.OS === "web") {
    return (
      <FormRow label={label} disabled={disabled} testID={testID}>
        <DateField {...field} />
      </FormRow>
    );
  }
  return (
    <>
      <FormRow label={label} value={shown} chevron onPress={() => setOpen(!open)} expanded={open} disabled={disabled} testID={testID} />
      {open && !disabled ? (
        <FormRowPanel>
          <DateField {...field} />
        </FormRowPanel>
      ) : null}
    </>
  );
}
