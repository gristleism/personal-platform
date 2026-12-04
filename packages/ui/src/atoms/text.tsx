import type { ReactNode } from "react";
import { Text, View, type StyleProp, type TextStyle } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

type TextProps = { children: ReactNode; numberOfLines?: number; testID?: string; style?: StyleProp<TextStyle> };

const makeStyles = (u: UnitTheme) => ({
  body: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  bodyMuted: { color: u.muted },
  title: { ...u.fonts.head, ...u.type.lg, color: u.fg },
  meta: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  metaFg: { color: u.fg },
  good: { color: u.good },
  bad: { color: u.bad },
  excerptBox: { paddingLeft: u.space.md, gap: u.space.xs },
});

/** Running text (16 / 1.5, regular). `muted` for secondary paragraphs. */
export function Body({ children, muted, numberOfLines, testID, style }: TextProps & { muted?: boolean }) {
  const s = useStyles(makeStyles);
  return (
    <Text style={[s.body, muted && s.bodyMuted, style]} numberOfLines={numberOfLines} testID={testID}>
      {children}
    </Text>
  );
}

/** The unit's one headline (20 / 1.3, weight 500): a practice unit's prompt or title. At most one per unit. */
export function Title({ children, numberOfLines, testID, style }: TextProps) {
  const s = useStyles(makeStyles);
  return (
    <Text style={[s.title, style]} numberOfLines={numberOfLines} testID={testID} accessibilityRole="header">
      {children}
    </Text>
  );
}

/** Small quiet text (13 / 1.35, muted). `tone` colours it: "fg" for emphasis, "good" / "bad" only for right / wrong (with words). */
export function Meta({ children, tone, numberOfLines, testID, style }: TextProps & { tone?: "fg" | "good" | "bad" }) {
  const s = useStyles(makeStyles);
  return (
    <Text style={[s.meta, tone === "fg" && s.metaFg, tone === "good" && s.good, tone === "bad" && s.bad, style]} numberOfLines={numberOfLines} testID={testID}>
      {children}
    </Text>
  );
}

/** Words quoted from a source: body text set off by a 1px rule in the text colour; optional locator ("p. 41") below. */
export function Excerpt({ children, locator, testID }: { children: ReactNode; locator?: string; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.excerptBox} testID={testID}>
      <Text style={s.body}>{children}</Text>
      {locator ? <Text style={s.meta}>{locator}</Text> : null}
    </View>
  );
}
