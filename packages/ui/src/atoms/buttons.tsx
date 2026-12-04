import type { ReactNode } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

export type ButtonVariant = "plain" | "primary" | "outline" | "solid" | "link";

const makeStyles = (u: UnitTheme) => ({
  base: {
    minHeight: u.touch,
    justifyContent: "center" as const,
    alignItems: "center" as const,
    borderRadius: u.radius,
  },
  // Prototype .u-btn: the one raised fill, regular label.
  plain: { paddingHorizontal: u.space.lg, paddingVertical: u.space.md, backgroundColor: u.raise },
  plainOn: { backgroundColor: u.fg },
  // .u-btn--primary: solid accent, weight 500 (the unit's one primary button).
  primary: { minHeight: u.optionHeight, paddingHorizontal: u.space.lg, paddingVertical: u.space.md, backgroundColor: u.accent },
  // .b-btn / .b-btn--solid: feed chrome (extend strip, end card), small regular label.
  outline: { paddingHorizontal: u.space.lg, paddingVertical: u.space.md, borderWidth: u.hairline, borderColor: u.fg },
  solid: { paddingHorizontal: u.space.lg, paddingVertical: u.space.md, borderWidth: u.hairline, borderColor: u.fg, backgroundColor: u.fg },
  link: { alignItems: "flex-start" as const },
  label: { ...u.fonts.regular, ...u.type.md, color: u.fg, textAlign: "center" as const },
  labelOn: { color: u.bg },
  labelPrimary: { ...u.fonts.strong, color: u.bg },
  labelSmall: { ...u.type.sm },
  labelSolid: { color: u.bg },
  labelLink: {
    ...u.fonts.regular,
    ...u.type.sm,
    color: u.muted,
    textAlign: "left" as const,
    textDecorationLine: "underline" as const,
    textDecorationColor: u.muted,
    ...(Platform.OS === "web" ? ({ textUnderlineOffset: u.underlineOffset } as object) : {}),
  },
  labelLinkOn: { color: u.fg, textDecorationColor: u.fg },
  dense: { paddingHorizontal: u.space.sm },
  pressed: { opacity: u.pressedOpacity },
  disabled: { opacity: u.disabledOpacity },
  icon: { width: u.touch, height: u.touch, alignItems: "center" as const, justifyContent: "center" as const, borderRadius: u.radius },
  row: { flexDirection: "row" as const, flexWrap: "wrap" as const, alignItems: "center" as const },
  stack: { flexDirection: "column" as const },
});

/**
 * A button that says what it does (sentence case, no arrows or emoji).
 * variant "plain": raised fill, regular label (default; `pressed` inverts it for a toggle that is on);
 * "primary": solid accent, weight 500, at most one per unit; "outline" / "solid": feed chrome
 * (extend strip, end card), small label; "link": quiet underlined small text for secondary actions.
 */
export function Button({
  label,
  onPress,
  variant = "plain",
  testID,
  pressed,
  disabled,
  accessibilityLabel,
  dense,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  /** Narrow side padding, for equal-width buttons in a row (the player's transport). */
  dense?: boolean;
  testID?: string;
  pressed?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const s = useStyles(makeStyles);
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: pressed, disabled }}
      style={({ pressed: down }) => [
        s.base,
        s[variant],
        dense && s.dense,
        variant === "plain" && pressed && s.plainOn,
        down && !disabled && s.pressed,
        disabled && s.disabled,
      ]}
    >
      <Text
        style={[
          variant === "link" ? s.labelLink : s.label,
          variant === "plain" && pressed && s.labelOn,
          variant === "primary" && s.labelPrimary,
          (variant === "outline" || variant === "solid") && s.labelSmall,
          variant === "solid" && s.labelSolid,
          variant === "link" && pressed && s.labelLinkOn,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** A 44pt square control holding a glyph or small drawing (e.g. video controls). `label` is read by screen readers. */
export function IconButton({ label, onPress, children, testID, disabled }: { label: string; onPress: () => void; children: ReactNode; testID?: string; disabled?: boolean }) {
  const s = useStyles(makeStyles);
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed: down }) => [s.icon, down && s.pressed, disabled && s.disabled]}
    >
      {children}
    </Pressable>
  );
}

const GAP = { none: 0, xs: "xs", sm: "sm", md: "md", lg: "lg", xl: "xl" } as const;
type Gap = keyof typeof GAP;
const gapOf = (u: UnitTheme, g: Gap) => (g === "none" ? 0 : u.space[GAP[g]]);

/** Horizontal group that wraps (buttons, chips). gap defaults to "sm"; `justify="between"` spreads it out. */
export function Row({ children, gap = "sm", justify, testID }: { children: ReactNode; gap?: Gap; justify?: "start" | "between" | "end"; testID?: string }) {
  const s = useStyles(makeStyles);
  const u = useStyles(gapStyles);
  return (
    <View
      testID={testID}
      style={[
        s.row,
        u[gap],
        justify === "between" && { justifyContent: "space-between" },
        justify === "end" && { justifyContent: "flex-end" },
      ]}
    >
      {children}
    </View>
  );
}

/** Vertical group with even spacing from the scale (default "md", 12). Use it instead of margins. */
export function Stack({ children, gap = "md", testID }: { children: ReactNode; gap?: Gap; testID?: string }) {
  const s = useStyles(makeStyles);
  const u = useStyles(gapStyles);
  return (
    <View testID={testID} style={[s.stack, u[gap]]}>
      {children}
    </View>
  );
}

const gapStyles = (u: UnitTheme) => ({
  none: { gap: gapOf(u, "none") },
  xs: { gap: gapOf(u, "xs") },
  sm: { gap: gapOf(u, "sm") },
  md: { gap: gapOf(u, "md") },
  lg: { gap: gapOf(u, "lg") },
  xl: { gap: gapOf(u, "xl") },
});
