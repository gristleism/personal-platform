import type { ReactNode, Ref } from "react";
import { Pressable, Text, View, type ViewInstance } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

/**
 * Settings-like form rows (iOS Settings, Base UI's field set): a section is a small muted label over a
 * hairline; a row is the label at the left and the value (muted) or a control at the right, a hairline under.
 * A row with `onPress` is one button ("Route, Subcutaneous") that opens something (a menu, a date picker).
 */

const makeStyles = (u: UnitTheme) => ({
  section: { gap: 0 },
  head: {
    flexDirection: "row" as const,
    justifyContent: "space-between" as const,
    gap: u.space.md,
    paddingTop: u.space.lg,
    paddingBottom: u.space.sm,
    borderBottomWidth: u.hairline,
    borderColor: u.line,
  },
  headText: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  row: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "space-between" as const,
    gap: u.space.md,
    minHeight: u.optionHeight,
    paddingVertical: u.space.xs,
    borderBottomWidth: u.hairline,
    borderColor: u.line,
  },
  label: { ...u.fonts.regular, ...u.type.md, color: u.fg, flexShrink: 0 },
  labelMuted: { color: u.muted },
  side: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "flex-end" as const, gap: u.space.sm, flexShrink: 1, minWidth: 0 },
  value: { ...u.fonts.regular, ...u.type.md, color: u.muted, textAlign: "right" as const, flexShrink: 1, fontVariant: ["tabular-nums" as const] },
  chevron: { ...u.fonts.regular, ...u.type.md, color: u.muted },
  pressed: { opacity: u.pressedOpacity },
  disabled: { opacity: u.disabledOpacity },
  below: { paddingVertical: u.space.sm, borderBottomWidth: u.hairline, borderColor: u.line },
});

/** A titled group of rows: `label` (13, muted) over a hairline, `right` at its right (a count, a total). */
export function FormSection({ label, right, children, testID }: { label: string; right?: string; children?: ReactNode; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.section} testID={testID}>
      <View style={s.head}>
        <Text style={s.headText} accessibilityRole="header">
          {label}
        </Text>
        {right ? (
          <Text style={s.headText} testID={testID ? `${testID}-right` : undefined}>
            {right}
          </Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/** The ">" a row that opens something ends with. Decorative: the row's role says it is a button. */
export function Chevron({ glyph = "›" }: { glyph?: string }) {
  const s = useStyles(makeStyles);
  return (
    <Text style={s.chevron} accessibilityElementsHidden importantForAccessibility="no" aria-hidden>
      {glyph}
    </Text>
  );
}

export type FormRowProps = {
  label: string;
  /** Shown muted at the right ("Subcutaneous", "Sat 5 Dec 2026"). */
  value?: string;
  /** Makes the whole row one button (spoken "<label>, <value>"). */
  onPress?: () => void;
  /** Draws "›" after the value (rows that open something). */
  chevron?: boolean;
  /** The trailing control (a NumberField, a Stepper, a Switch...). */
  children?: ReactNode;
  disabled?: boolean;
  /** Spoken state of a row that shows something under it (DateRow). */
  expanded?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** The row's view, to anchor a menu to it. */
  rowRef?: Ref<ViewInstance>;
  testID?: string;
};

/**
 * One row of a form, at least 48pt high: label left; value (muted) and/or a trailing control right;
 * hairline under. Ids: the row is `testID`, the value `${testID}-value`.
 */
export function FormRow({ label, value, onPress, chevron, children, disabled, expanded, accessibilityLabel, accessibilityHint, rowRef, testID }: FormRowProps) {
  const s = useStyles(makeStyles);
  const side = (
    <View style={s.side}>
      {value !== undefined ? (
        <Text style={s.value} numberOfLines={1} testID={testID ? `${testID}-value` : undefined}>
          {value}
        </Text>
      ) : null}
      {children}
      {chevron ? <Chevron /> : null}
    </View>
  );
  if (!onPress) {
    return (
      <View style={[s.row, disabled && s.disabled]} testID={testID} ref={rowRef}>
        <Text style={s.label} accessibilityElementsHidden={!!children} importantForAccessibility={children ? "no" : "auto"}>
          {label}
        </Text>
        {side}
      </View>
    );
  }
  return (
    <Pressable
      ref={rowRef}
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      // Label and value are visible text, so they name the row; a given label or a control beside it overrides.
      accessibilityLabel={accessibilityLabel ?? (children ? label : undefined)}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled, ...(expanded !== undefined ? { expanded } : {}) }}
      style={({ pressed }) => [s.row, pressed && !disabled && s.pressed, disabled && s.disabled]}
    >
      <Text style={[s.label, disabled && s.labelMuted]}>{label}</Text>
      {side}
    </Pressable>
  );
}

/** What opens under a row (an inline date picker), with the row's hairline under it. */
export function FormRowPanel({ children, testID }: { children: ReactNode; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.below} testID={testID}>
      {children}
    </View>
  );
}
