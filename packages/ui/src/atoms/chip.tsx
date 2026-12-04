import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

const makeStyles = (u: UnitTheme) => ({
  chips: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: u.space.xs },
  chip: {
    minHeight: u.touch,
    paddingHorizontal: u.space.md,
    justifyContent: "center" as const,
    borderWidth: u.hairline,
    borderColor: u.line,
  },
  chipOn: { backgroundColor: u.fg, borderColor: u.fg },
  chipText: { ...u.fonts.regular, ...u.type.sm, color: u.fg },
  chipTextOn: { color: u.bg },
  badge: { ...u.fonts.regular, ...u.type.sm, color: u.muted, backgroundColor: u.raise, paddingHorizontal: u.space.xs, fontVariant: ["tabular-nums" as const] },
  badgeFg: { color: u.fg },
  badgeGood: { color: u.good },
  badgeBad: { color: u.bad },
  pressed: { opacity: u.pressedOpacity },
});

/** A small toggle for quick picks ("Too easy", "Failed a set"). */
export function Chip({ label, selected, onPress, testID }: { label: string; selected?: boolean; onPress: () => void; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => [s.chip, selected && s.chipOn, pressed && s.pressed]}
      testID={testID}
    >
      <Text style={[s.chipText, selected && s.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

/** A wrapping group of chips. */
export function Chips({ children, testID }: { children: ReactNode; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.chips} testID={testID}>
      {children}
    </View>
  );
}

/**
 * A count or a one-word state in a small grey box, after a label (are.na's "Channels 286", "Review 3").
 * Not a button. `tone` "fg" for emphasis, "good" / "bad" only next to words that say right / wrong.
 */
export function Badge({ children, tone, testID, accessibilityLabel }: { children: string | number; tone?: "fg" | "good" | "bad"; testID?: string; accessibilityLabel?: string }) {
  const s = useStyles(makeStyles);
  return (
    <Text style={[s.badge, tone === "fg" && s.badgeFg, tone === "good" && s.badgeGood, tone === "bad" && s.badgeBad]} testID={testID} accessibilityLabel={accessibilityLabel}>
      {String(children)}
    </Text>
  );
}
