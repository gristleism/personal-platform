import { Fragment, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

/**
 * The app header (Marginalia's, NAV.md): one row over a hairline with the gutter. It holds either a
 * breadcrumb ("Topics / Ikebana", the last crumb current), a page title, or a back link ("Back to
 * Library"), then any header actions (a display switch, "Ask") and a small brand at the right.
 */

const makeStyles = (u: UnitTheme) => ({
  header: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: u.space.md,
    paddingHorizontal: u.gutter,
    paddingVertical: u.space.sm,
    borderBottomWidth: u.hairline,
    borderBottomColor: u.line,
    backgroundColor: u.bg,
  },
  crumbs: { flex: 1, minWidth: 0, flexDirection: "row" as const, alignItems: "center" as const },
  crumb: { minHeight: u.touch, justifyContent: "center" as const },
  crumbCurrent: { flexShrink: 1, minWidth: 0 },
  crumbText: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  crumbUp: { color: u.muted },
  sep: { ...u.fonts.regular, ...u.type.md, color: u.line, paddingHorizontal: u.space.sm },
  brand: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  back: { flex: 1, minWidth: 0, minHeight: u.touch, justifyContent: "center" as const },
  backText: { ...u.fonts.regular, ...u.type.md, color: u.fg, textDecorationLine: "underline" as const, textDecorationColor: u.fg },
  pressed: { opacity: u.pressedOpacity },
});

/** The header row. Children: a Breadcrumb, HeaderTitle or BackLink first, then HeaderActions and a Brand. */
export function Header({ children, testID }: { children: ReactNode; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.header} testID={testID}>
      {children}
    </View>
  );
}

export type Crumb = { label: string; onPress?: () => void; accessibilityLabel?: string; testID?: string };

/**
 * "Up / Current": every crumb but the last is muted and goes up (a link); the last is the current place
 * in ink (a button when it has `onPress`, e.g. back to the top). Separated by a "/" in the line colour.
 */
export function Breadcrumb({ crumbs, testID }: { crumbs: Crumb[]; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.crumbs} accessibilityRole="header" testID={testID}>
      {crumbs.map((c, i) => {
        const last = i === crumbs.length - 1;
        const text = (
          <Text style={[s.crumbText, !last && s.crumbUp]} numberOfLines={last ? 1 : undefined}>
            {c.label}
          </Text>
        );
        return (
          <Fragment key={`${i}-${c.label}`}>
            {c.onPress ? (
              <Pressable
                style={({ pressed }) => [s.crumb, last && s.crumbCurrent, pressed && s.pressed]}
                accessibilityRole={last ? "button" : "link"}
                accessibilityLabel={c.accessibilityLabel}
                testID={c.testID}
                onPress={c.onPress}
              >
                {text}
              </Pressable>
            ) : (
              <View style={[s.crumb, last && s.crumbCurrent]} testID={c.testID}>
                {text}
              </View>
            )}
            {last ? null : (
              <Text style={s.sep} aria-hidden>
                /
              </Text>
            )}
          </Fragment>
        );
      })}
    </View>
  );
}

/** The page name at the left of the header (a top-level page). */
export function HeaderTitle({ children, testID }: { children: string; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.crumbs}>
      <View style={s.crumb}>
        <Text style={s.crumbText} accessibilityRole="header" testID={testID}>
          {children}
        </Text>
      </View>
    </View>
  );
}

/** "Back to <place>": underlined, fills the left of the header. */
export function BackLink({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <Pressable style={({ pressed }) => [s.back, pressed && s.pressed]} accessibilityRole="link" testID={testID} onPress={onPress}>
      <Text style={s.backText} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A word in the header that does something ("Ask"), 44 pt tall. */
export function HeaderAction({ label, onPress, accessibilityLabel, testID }: { label: string; onPress: () => void; accessibilityLabel?: string; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <Pressable style={({ pressed }) => [s.crumb, pressed && s.pressed]} accessibilityRole="button" accessibilityLabel={accessibilityLabel} testID={testID} onPress={onPress}>
      <Text style={s.crumbText}>{label}</Text>
    </Pressable>
  );
}

/** The app's name, small and muted, at the right of the header. */
export function Brand({ children }: { children: string }) {
  const s = useStyles(makeStyles);
  return <Text style={s.brand}>{children}</Text>;
}
