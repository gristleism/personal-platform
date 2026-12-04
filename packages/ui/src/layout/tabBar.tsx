import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStyles, type UnitTheme } from "../theme";
import { tabBarHeight, tabMark } from "../theme/tokens";

const makeStyles = (u: UnitTheme) => ({
  tabs: { flexDirection: "row" as const, borderTopWidth: u.hairline, borderColor: u.line, backgroundColor: u.bg },
  tab: { flex: 1, alignItems: "center" as const, justifyContent: "center" as const, minHeight: u.touch, paddingVertical: u.space.md },
  tabOn: { borderBottomWidth: u.tabIndicator, borderColor: u.fg },
  tabText: { ...u.fonts.regular, ...u.type.md, color: u.muted },
  tabTextOn: { color: u.fg },
  pressed: { opacity: u.pressedOpacity },
});

export type TabItem<K extends string> = { key: K; label: string; testID?: string };

/** The bottom tab bar: plain text labels, the active one in the text colour with an underline. */
export function TextTabBar<K extends string>({ tabs, active, onSelect, bottomInset = 0 }: { tabs: TabItem<K>[]; active: K; onSelect: (key: K) => void; bottomInset?: number }) {
  const s = useStyles(makeStyles);
  return (
    <View style={[s.tabs, { paddingBottom: bottomInset }]} accessibilityRole="tablist">
      {tabs.map((t) => {
        const on = t.key === active;
        return (
          <Pressable
            key={t.key}
            onPress={() => onSelect(t.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={({ pressed }) => [s.tab, on && s.tabOn, pressed && s.pressed]}
            testID={t.testID}
          >
            <Text style={[s.tabText, on && s.tabTextOn]}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const makeBarStyles = (u: UnitTheme) => ({
  bar: { flexDirection: "row" as const, borderTopWidth: u.hairline, borderTopColor: u.line, backgroundColor: u.bg },
  tab: { flex: 1, minHeight: tabBarHeight, alignItems: "center" as const, justifyContent: "center" as const },
  // The current tab: a thick bar along its foot, the full width of the tab.
  tabLine: { position: "absolute" as const, bottom: 0, left: 0, right: 0, height: tabMark, backgroundColor: u.fg },
  tabText: { ...u.fonts.regular, ...u.type.md, color: u.muted },
  tabOn: { color: u.fg },
  tabCount: { ...u.fonts.regular, ...u.type.sm },
  pressed: { opacity: u.pressedOpacity },
});

export type BarTab<K extends string> = { id: K; label: string; count?: number };

/**
 * The app's bottom bar (Marginalia's, the reference design): text tabs filling the width, 52 pt tall, the
 * current one in ink with a 4 pt bar along its foot; a tab may show a count after its name ("Review 3",
 * read as "Review, 3 due" with `countWord="due"`). Pads itself by the bottom safe-area inset.
 * Tab test ids are `tabTestID(id)` (default `${testID}-${id}`).
 */
export function TabBar<K extends string>({
  tabs,
  current,
  onPress,
  testID,
  tabTestID,
  countWord,
}: {
  tabs: readonly BarTab<K>[];
  current: K;
  onPress: (id: K) => void;
  testID?: string;
  tabTestID?: (id: K) => string;
  countWord?: string;
}) {
  const s = useStyles(makeBarStyles);
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.bar, { paddingBottom: insets.bottom }]} accessibilityRole="tablist" testID={testID}>
      {tabs.map((t) => {
        const on = t.id === current;
        return (
          <Pressable
            key={t.id}
            style={({ pressed }) => [s.tab, pressed && s.pressed]}
            accessibilityRole="tab"
            aria-selected={on}
            accessibilityLabel={t.count ? `${t.label}, ${t.count}${countWord ? ` ${countWord}` : ""}` : t.label}
            testID={tabTestID ? tabTestID(t.id) : testID ? `${testID}-${t.id}` : undefined}
            onPress={() => onPress(t.id)}
          >
            {on ? <View style={s.tabLine} /> : null}
            <Text style={[s.tabText, on && s.tabOn]} numberOfLines={1}>
              {t.label}
              {t.count ? <Text style={s.tabCount}>{` ${t.count}`}</Text> : null}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
