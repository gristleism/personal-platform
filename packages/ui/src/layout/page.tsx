import type { ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

/**
 * A page of an app (Marginalia's navigation pages): a scrolling column with the side gutter, groups under
 * a muted label and a hairline, and the one 20 px headline of a pushed screen.
 */

const makeStyles = (u: UnitTheme) => ({
  page: { flex: 1, backgroundColor: u.bg },
  pad: { paddingHorizontal: u.gutter, paddingBottom: u.space.xxxl },
  section: { paddingTop: u.space.xxl },
  sectionFirst: { paddingTop: u.space.xl },
  label: { ...u.fonts.regular, ...u.type.sm, color: u.muted, paddingBottom: u.space.sm, borderBottomWidth: u.hairline, borderBottomColor: u.line, marginBottom: u.space.md },
  headline: { ...u.fonts.head, ...u.type.lg, color: u.fg, paddingBottom: u.space.md },
});

/** A scrolling page with the side gutter. `focusable` for a page with nothing to tap, so a keyboard can still scroll it. */
export function Page({ children, testID, focusable }: { children: ReactNode; testID?: string; focusable?: boolean }) {
  const s = useStyles(makeStyles);
  return (
    <ScrollView style={s.page} contentContainerStyle={s.pad} testID={testID} keyboardShouldPersistTaps="handled" focusable={focusable}>
      {children}
    </ScrollView>
  );
}

/** A group under a muted label and a hairline (the label is optional for the first group of a page). */
export function Section({ label, children, first, testID }: { label?: string; children: ReactNode; first?: boolean; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={first ? s.sectionFirst : s.section} testID={testID}>
      {label ? (
        <Text style={s.label} accessibilityRole="header">
          {label}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

/** The one 20 px line of a pushed screen: what it is about. */
export function Headline({ children, testID }: { children: string; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <Text style={s.headline} accessibilityRole="header" testID={testID}>
      {children}
    </Text>
  );
}
