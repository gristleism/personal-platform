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
  pressed: { opacity: u.pressedOpacity },
});

export type TextActionProps = { label: string; onPress: () => void; testID?: string };
/** @deprecated name: the props of a card's action are `TextActionProps`. */
export type CardAction = TextActionProps;

/** A quiet underlined text action (13), 44pt tall: the one action in a card footer or a top bar. */
export function TextAction({ label, onPress, testID }: TextActionProps) {
  const s = useStyles(makeStyles);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [s.action, pressed && s.pressed]} testID={testID}>
      <Text style={s.actionText}>{label}</Text>
    </Pressable>
  );
}
