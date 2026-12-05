import { useState, type ReactNode } from "react";
import { Platform, Pressable, Text, TextInput, View, type AccessibilityActionEvent, type TextInputProps } from "react-native";
import { useStyles, useUnitTheme, type UnitTheme } from "../theme";
import { formControl as F } from "../theme/tokens";
import { WEEKDAYS_LONG, WEEKDAYS_SHORT, weekdayOrder } from "./dates";
import { FormRow } from "./rows";

/**
 * The form controls that sit in a FormRow's trailing slot or under it (Base UI's set: Switch, Toggle Group,
 * Number Field; plus a stepper and weekday squares). Square, hairline boxes; the chosen state is inverted
 * (ink fill, paper text). Every one is bound to a form with `form.values[name]` and `form.set(name, v)`.
 */

const knobInset = (F.switchHeight - F.switchKnob) / 2 - 1;

const makeStyles = (u: UnitTheme) => ({
  // Switch
  switchHit: { justifyContent: "center" as const, minHeight: u.touch },
  switchBox: {
    width: F.switchWidth,
    height: F.switchHeight,
    borderWidth: u.hairline,
    borderColor: u.muted,
    borderRadius: u.radius,
    backgroundColor: "transparent",
    justifyContent: "center" as const,
  },
  switchOn: { backgroundColor: u.fg, borderColor: u.fg },
  knob: { width: F.switchKnob, height: F.switchKnob, borderRadius: u.radius, backgroundColor: u.muted, marginLeft: knobInset },
  knobOn: { backgroundColor: u.bg, marginLeft: F.switchWidth - F.switchKnob - knobInset - u.hairline * 2 },
  // Segmented control
  segments: { flexDirection: "row" as const, borderWidth: u.hairline, borderColor: u.fg, borderRadius: u.radius, marginVertical: u.space.sm },
  segment: {
    flex: 1,
    minHeight: u.touch,
    paddingHorizontal: u.space.xs,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    borderLeftWidth: u.hairline,
    borderColor: u.fg,
  },
  segmentFirst: { borderLeftWidth: 0 },
  segmentOn: { backgroundColor: u.fg },
  segmentText: { ...u.fonts.regular, ...u.type.sm, color: u.fg, textAlign: "center" as const },
  segmentTextOn: { color: u.bg },
  // Stepper
  stepper: { flexDirection: "row" as const, alignItems: "stretch" as const, borderWidth: u.hairline, borderColor: u.line, borderRadius: u.radius },
  stepButton: { minWidth: u.touch, minHeight: u.touch, alignItems: "center" as const, justifyContent: "center" as const },
  stepValue: {
    minWidth: F.stepperValue,
    paddingHorizontal: u.space.sm,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    borderLeftWidth: u.hairline,
    borderRightWidth: u.hairline,
    borderColor: u.line,
  },
  stepText: { ...u.fonts.regular, ...u.type.md, color: u.fg, fontVariant: ["tabular-nums" as const] },
  unit: { ...u.fonts.regular, ...u.type.md, color: u.muted },
  withUnit: { flexDirection: "row" as const, alignItems: "center" as const, gap: u.space.sm },
  // Number field
  number: {
    width: F.numberWidth,
    paddingHorizontal: u.space.md,
    borderWidth: u.hairline,
    borderColor: u.line,
    borderRadius: u.radius,
    backgroundColor: u.bg,
    color: u.fg,
    textAlign: "right" as const,
    ...u.fonts.regular,
    fontSize: u.type.md.fontSize,
    fontVariant: ["tabular-nums" as const],
    ...(Platform.OS === "web" ? ({ outlineWidth: 0, minHeight: u.touch, lineHeight: u.type.md.lineHeight } as object) : { height: u.touch, paddingVertical: 0 }),
  },
  numberFocused: { borderColor: u.fg },
  // Weekdays
  days: { flexDirection: "row" as const, gap: u.space.xs, marginVertical: u.space.sm },
  day: {
    flex: 1,
    aspectRatio: 1,
    minHeight: u.touch,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    borderWidth: u.hairline,
    borderColor: u.line,
    borderRadius: u.radius,
  },
  dayOn: { backgroundColor: u.fg, borderColor: u.fg },
  dayText: { ...u.fonts.regular, ...u.type.sm, color: u.fg },
  dayTextOn: { color: u.bg },
  noTouch: { pointerEvents: "none" as const },
  pressed: { opacity: u.pressedOpacity },
  disabled: { opacity: u.disabledOpacity },
});

/** The drawn switch (no role of its own: `Switch` and `SwitchRow` carry it). */
function SwitchMark({ value, testID }: { value: boolean; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={[s.switchBox, value && s.switchOn]} testID={testID} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[s.knob, value && s.knobOn]} />
    </View>
  );
}

/**
 * An on/off control drawn in the system's look: a square outline with a muted knob at the left when off, an ink
 * box with a paper knob at the right when on. Role switch with its checked state; a 44pt tall hit area.
 */
export function Switch({ value, onChange, accessibilityLabel, disabled, testID }: { value: boolean; onChange: (next: boolean) => void; accessibilityLabel: string; disabled?: boolean; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <Pressable
      testID={testID}
      onPress={() => onChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      aria-checked={value}
      style={({ pressed }) => [s.switchHit, pressed && s.pressed, disabled && s.disabled]}
    >
      <SwitchMark value={value} />
    </Pressable>
  );
}

/** A form row whose whole width is one switch ("Ends"). The switch mark is `${testID}-switch`. */
export function SwitchRow({ label, value, onChange, disabled, testID }: { label: string; value: boolean; onChange: (next: boolean) => void; disabled?: boolean; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <Pressable
      testID={testID}
      onPress={() => onChange(!value)}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      aria-checked={value}
      style={({ pressed }) => [pressed && s.pressed, disabled && s.disabled]}
    >
      <View style={s.noTouch} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <FormRow label={label}>
          <SwitchMark value={value} testID={testID ? `${testID}-switch` : undefined} />
        </FormRow>
      </View>
    </Pressable>
  );
}

export type SegmentOption<T> = { value: T; label: string };

/**
 * One choice of 2-5, always visible (Base UI's Toggle Group with one value): a bordered strip of equal
 * segments, the chosen one inverted. Labels stay on one line and shrink to fit on native. Role radiogroup /
 * radio. Ids: `${testID}-${value}`.
 */
export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  accessibilityLabel,
  disabled,
  testID,
}: {
  options: readonly SegmentOption<T>[];
  value: T | null;
  onChange: (next: T) => void;
  accessibilityLabel: string;
  disabled?: boolean;
  testID?: string;
}) {
  const s = useStyles(makeStyles);
  return (
    <View style={[s.segments, disabled && s.disabled]} accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel} testID={testID}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            testID={testID ? `${testID}-${o.value}` : undefined}
            onPress={() => {
              if (!on) onChange(o.value);
            }}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            accessibilityState={{ checked: on, disabled: !!disabled }}
            aria-checked={on}
            style={({ pressed }) => [s.segment, i === 0 && s.segmentFirst, on && s.segmentOn, pressed && !on && s.pressed]}
          >
            <Text style={[s.segmentText, on && s.segmentTextOn]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={F.minFontScale}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** `value` moved by `delta` steps and kept in [min, max]. */
export const stepValue = (value: number, delta: number, min: number, max: number): number => Math.min(max, Math.max(min, value + delta));

/**
 * A small whole number in a range ("Every 7 days"): "− n +" in one box. On native it is one adjustable
 * element (swipe up / down) with increment / decrement actions; on web the two buttons are reachable on their
 * own. The buttons are 44pt and disabled at the bounds. Ids: `${testID}-decrement`, `-increment`, `-value`.
 */
export function Stepper({
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
  accessibilityLabel,
  decreaseLabel = "Decrease",
  increaseLabel = "Increase",
  format = String,
  disabled,
  testID,
}: {
  value: number;
  onChange: (next: number) => void;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  accessibilityLabel: string;
  decreaseLabel?: string;
  increaseLabel?: string;
  /** How the value is shown and spoken (a time, a padded number). */
  format?: (value: number) => string;
  disabled?: boolean;
  testID?: string;
}) {
  const s = useStyles(makeStyles);
  const canDown = !disabled && value > min;
  const canUp = !disabled && value < max;
  const move = (delta: number) => {
    const next = stepValue(value, delta, min, max);
    if (next !== value) onChange(next);
  };
  const shown = format(value);
  const web = Platform.OS === "web";
  const button = (kind: "decrement" | "increment") => {
    const can = kind === "decrement" ? canDown : canUp;
    return (
      <Pressable
        testID={testID ? `${testID}-${kind}` : undefined}
        onPress={() => move(kind === "decrement" ? -step : step)}
        disabled={!can}
        accessibilityRole="button"
        accessibilityLabel={`${kind === "decrement" ? decreaseLabel : increaseLabel} ${accessibilityLabel}`}
        accessibilityState={{ disabled: !can }}
        accessibilityElementsHidden={!web}
        importantForAccessibility={web ? "auto" : "no-hide-descendants"}
        style={({ pressed }) => [s.stepButton, !can && s.disabled, pressed && s.pressed]}
      >
        <Text style={s.stepText}>{kind === "decrement" ? "−" : "+"}</Text>
      </Pressable>
    );
  };
  const box = (
    <View
      style={s.stepper}
      testID={testID}
      accessible={!web}
      accessibilityRole={web ? undefined : "adjustable"}
      role={web ? "group" : undefined}
      accessibilityLabel={accessibilityLabel}
      // On web the group carries no value (aria-value* is not allowed on a group); the buttons say what they do.
      accessibilityValue={web ? undefined : { min, max, now: value, text: unit ? `${shown} ${unit}` : shown }}
      accessibilityActions={web ? undefined : [{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={web ? undefined : (e: AccessibilityActionEvent) => move(e.nativeEvent.actionName === "increment" ? step : -step)}
    >
      {button("decrement")}
      <View style={s.stepValue}>
        <Text style={s.stepText} testID={testID ? `${testID}-value` : undefined} accessibilityLiveRegion="polite">
          {shown}
        </Text>
      </View>
      {button("increment")}
    </View>
  );
  if (!unit) return box;
  return (
    <View style={s.withUnit}>
      {box}
      <Text style={s.unit} accessibilityElementsHidden importantForAccessibility="no" aria-hidden>
        {unit}
      </Text>
    </View>
  );
}

/**
 * What a number field keeps of typed text: digits, and with `decimal` one decimal point (a comma becomes a
 * point) and a leading minus when `negative`.
 */
export function cleanNumber(text: string, { decimal = true, negative = false }: { decimal?: boolean; negative?: boolean } = {}): string {
  let out = "";
  let point = false;
  for (const [i, ch] of [...text.replace(/,/g, ".")].entries()) {
    if (ch >= "0" && ch <= "9") out += ch;
    else if (ch === "." && decimal && !point) {
      out += ch;
      point = true;
    } else if (ch === "-" && negative && i === 0) out += ch;
  }
  return out;
}

/** `text` kept in [min, max] when it is a number; anything else unchanged. */
export function clampNumberText(text: string, min?: number, max?: number): string {
  if (text.trim() === "" || Number.isNaN(Number(text))) return text;
  const n = Number(text);
  if (min !== undefined && n < min) return String(min);
  if (max !== undefined && n > max) return String(max);
  return text;
}

/**
 * A compact, right-aligned number box for a row's trailing slot ("Amount  [ 2 ] mg"). The value stays a string
 * (what was typed); typing keeps only a number's characters and leaving the field puts it back inside
 * [min, max]. `unit` is plain text or a `UnitMenu`. The input is `testID`.
 */
export function NumberField({
  value,
  onChangeText,
  unit,
  keyboardType = "decimal-pad",
  min,
  max,
  placeholder,
  accessibilityLabel,
  onBlur,
  editable,
  testID,
}: {
  value: string;
  onChangeText: (text: string) => void;
  unit?: string | ReactNode;
  keyboardType?: Extract<TextInputProps["keyboardType"], "decimal-pad" | "number-pad" | "numeric" | "numbers-and-punctuation">;
  min?: number;
  max?: number;
  placeholder?: string;
  accessibilityLabel: string;
  onBlur?: () => void;
  editable?: boolean;
  testID?: string;
}) {
  const s = useStyles(makeStyles);
  const u = useUnitTheme();
  const [focused, setFocused] = useState(false);
  const decimal = keyboardType !== "number-pad";
  const negative = min !== undefined && min < 0;
  return (
    <View style={s.withUnit}>
      <TextInput
        testID={testID}
        value={value}
        onChangeText={(t) => onChangeText(cleanNumber(t, { decimal, negative }))}
        keyboardType={keyboardType}
        inputMode={decimal ? "decimal" : "numeric"}
        placeholder={placeholder}
        placeholderTextColor={u.muted}
        accessibilityLabel={typeof unit === "string" ? `${accessibilityLabel}, ${unit}` : accessibilityLabel}
        editable={editable}
        selectTextOnFocus
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          const clamped = clampNumberText(value, min, max);
          if (clamped !== value) onChangeText(clamped);
          onBlur?.();
        }}
        style={[s.number, focused && s.numberFocused]}
      />
      {typeof unit === "string" ? (
        <Text style={s.unit} accessibilityElementsHidden importantForAccessibility="no" aria-hidden>
          {unit}
        </Text>
      ) : (
        unit
      )}
    </View>
  );
}

/** `days` with `day` added or taken out, sorted (0 = Sunday). */
export const toggleDay = (days: readonly number[], day: number): number[] => (days.includes(day) ? days.filter((d) => d !== day) : [...days, day]).sort((a, b) => a - b);

/**
 * Days of the week as 7 square toggles, inverted when on (0 = Sunday). `labels` are what the squares show and
 * `names` what is spoken, both indexed from Sunday; `firstDay` is the first square (1 = Monday). Role checkbox
 * each. Ids: `${testID}-${day}`.
 */
export function WeekdayPicker({
  value,
  onChange,
  labels = WEEKDAYS_SHORT,
  names = WEEKDAYS_LONG,
  firstDay = 1,
  accessibilityLabel,
  disabled,
  testID,
}: {
  value: readonly number[];
  onChange: (next: number[]) => void;
  labels?: readonly string[];
  names?: readonly string[];
  firstDay?: number;
  accessibilityLabel?: string;
  disabled?: boolean;
  testID?: string;
}) {
  const s = useStyles(makeStyles);
  return (
    <View style={[s.days, disabled && s.disabled]} testID={testID} accessibilityLabel={accessibilityLabel} role="group">
      {weekdayOrder(firstDay).map((d) => {
        const on = value.includes(d);
        return (
          <Pressable
            key={d}
            testID={testID ? `${testID}-${d}` : undefined}
            onPress={() => onChange(toggleDay(value, d))}
            disabled={disabled}
            accessibilityRole="checkbox"
            accessibilityLabel={names[d]}
            accessibilityState={{ checked: on, disabled: !!disabled }}
            aria-checked={on}
            style={({ pressed }) => [s.day, on && s.dayOn, pressed && s.pressed]}
          >
            <Text style={[s.dayText, on && s.dayTextOn]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={F.minFontScale}>
              {labels[d]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
