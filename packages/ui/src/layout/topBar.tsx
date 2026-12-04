import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

const makeStyles = (u: UnitTheme) => ({
  topBar: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: u.space.sm,
    minHeight: u.touch,
    paddingHorizontal: u.gutter,
    borderBottomWidth: u.hairline,
    borderColor: u.line,
  },
  topTitle: { ...u.fonts.regular, ...u.type.md, color: u.fg, flex: 1 },
  back: { width: u.touch, height: u.touch, justifyContent: "center" as const },
  backGlyph: { ...u.fonts.regular, ...u.type.lg, color: u.fg },
  pressed: { opacity: u.pressedOpacity },
});

/** The screen's top bar: a plain title over a hairline, an optional back control and one trailing control. */
export function TopBar({ title, onBack, right, testID }: { title: string; onBack?: () => void; right?: ReactNode; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.topBar} testID={testID}>
      {onBack ? (
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" style={({ pressed }) => [s.back, pressed && s.pressed]} testID={testID ? `${testID}-back` : undefined}>
          <Text style={s.backGlyph}>‹</Text>
        </Pressable>
      ) : null}
      <Text style={s.topTitle} accessibilityRole="header" numberOfLines={1}>
        {title}
      </Text>
      {right}
    </View>
  );
}
