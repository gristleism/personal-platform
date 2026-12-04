import { Pressable, View } from "react-native";
import { Icon } from "../icons";
import { useStyles, type UnitTheme } from "../theme";
import { displayIcon } from "../theme/tokens";

/**
 * The List / Spacious / Dense display switch (after are.na's "Default channel display"): a 44 pt icon
 * button whose icon shows how the page is drawn now; a tap moves to the next mode. Pages pick which modes
 * they offer (Marginalia's Library: Spacious, Dense, List; its Topics: Cards, List). Keep the choice with
 * `createPersistedStore` (@platform/ui/storage); draw the page with BlockGrid `density` or rows.
 *
 * A separate entry (`@platform/ui/display`) because the icons need react-native-svg.
 */
export type DisplayMode = "spacious" | "dense" | "list" | "cards";
export const DISPLAY_LABEL: Record<DisplayMode, string> = { list: "List", spacious: "Spacious", dense: "Dense", cards: "Cards" };

/** The mode after `current` in `modes` (wrapping). */
export const nextDisplay = <T extends DisplayMode>(modes: readonly T[], current: T): T => modes[(modes.indexOf(current) + 1) % modes.length]!;

const makeStyles = (u: UnitTheme) => ({
  button: { minWidth: u.touch, minHeight: u.touch, alignItems: "center" as const, justifyContent: "center" as const },
  pressed: { opacity: u.pressedOpacity },
});

export function DisplaySwitch<T extends DisplayMode>({
  value,
  modes,
  onChange,
  labels = DISPLAY_LABEL,
  testID,
}: {
  value: T;
  modes: readonly T[];
  onChange: (next: T) => void;
  labels?: Record<DisplayMode, string>;
  testID?: string;
}) {
  const s = useStyles(makeStyles);
  const after = nextDisplay(modes, value);
  return (
    <Pressable
      style={({ pressed }) => [s.button, pressed && s.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`Display: ${labels[value]}. Show as ${labels[after]}`}
      testID={testID}
      onPress={() => onChange(after)}
    >
      <View testID={testID ? `${testID}-${value}` : undefined}>
        <Icon name={value} size={displayIcon} />
      </View>
    </Pressable>
  );
}
