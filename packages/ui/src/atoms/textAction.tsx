import { Platform, Pressable, Text } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

const makeStyles = (u: UnitTheme) => ({
  action: { minHeight: u.touch, justifyContent: "center" as const },
  actionText: {
    ...u.fonts.regular,
    ...u.type.sm,
    color: u.fg,
    textDecorationLine: "underline" as const,
    textDecorationColor: u.fg,
    ...(Platform.OS === "web" ? ({ textUnderlineOffset: u.underlineOffset } as object) : {}),
  },
  link: { minHeight: u.touch, justifyContent: "center" as const, alignSelf: "flex-start" as const },
  pressed: { opacity: u.pressedOpacity },
});

export type TextActionProps = { label: string; onPress: () => void; testID?: string; /** When the spoken text differs ("Remove, Abdomen"). */ accessibilityLabel?: string };
/** @deprecated name: the props of a card's action are `TextActionProps`. */
export type CardAction = TextActionProps;

/** A quiet underlined text action (13), 44pt tall: the one action in a card footer or a top bar. */
export function TextAction({ label, onPress, testID, accessibilityLabel }: TextActionProps) {
  const s = useStyles(makeStyles);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} style={({ pressed }) => [s.action, pressed && s.pressed]} testID={testID}>
      <Text style={s.actionText}>{label}</Text>
    </Pressable>
  );
}

/** Tap style 3: underlined text that goes to another place (read as a link), on its own line. */
export function TextLink({ label, onPress, testID, disabled }: { label: string; onPress: () => void; testID?: string; disabled?: boolean }) {
  const s = useStyles(makeStyles);
  return (
    <Pressable testID={testID} onPress={onPress} disabled={disabled} accessibilityRole="link" style={({ pressed }) => [s.link, pressed && s.pressed]}>
      <Text style={s.actionText}>{label}</Text>
    </Pressable>
  );
}
