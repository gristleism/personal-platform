import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { TextLink } from "../atoms/textAction";
import { useStyles, type UnitTheme } from "../theme";

const makeStyles = (u: UnitTheme) => ({
  empty: { paddingVertical: u.space.sm, gap: u.space.xs },
  text: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
});

/**
 * What a list or page says when there is nothing in it: one quiet line in words that say what will be
 * here and how it gets here ("Nothing saved yet. Save a post from its actions in Today."), and at most
 * one way forward as a text link. No pictures, no headline.
 */
export function EmptyState({ children, action, testID }: { children: ReactNode; action?: { label: string; onPress: () => void; testID?: string }; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.empty} testID={testID}>
      <Text style={s.text}>{children}</Text>
      {action ? <TextLink {...action} /> : null}
    </View>
  );
}

/**
 * A quiet line while something loads ("Loading your plan…"). No spinner: the line is announced, and
 * a screen that has cached data shows that instead. Default words "Loading".
 */
export function Loading({ label = "Loading", testID = "loading" }: { label?: string; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.empty} testID={testID} accessibilityRole="progressbar" accessibilityLabel={label}>
      <Text style={s.text} accessibilityLiveRegion="polite">{`${label}…`}</Text>
    </View>
  );
}
