import { Pressable, Text, View } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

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
