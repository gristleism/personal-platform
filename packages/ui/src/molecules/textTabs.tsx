import { Pressable, Text, View } from "react-native";
import { useStyles, type UnitTheme } from "../theme";
import { lineIndicator } from "../theme/tokens";

/**
 * Tap style 2: a row of text tabs that switch what a page shows (Podcasts, Videos, Reading). A tab may
 * carry a count, shown after its name in a small grey box (are.na's "Channels 286"). The current tab is
 * in ink with a 2 px line under it. For the bottom bar of an app, see TabBar / TextTabBar (layout).
 */

const makeStyles = (u: UnitTheme) => ({
  tabs: { flexDirection: "row" as const, gap: u.space.xl, borderBottomWidth: u.hairline, borderBottomColor: u.line },
  tab: { minHeight: u.touch, justifyContent: "center" as const },
  tabText: { ...u.fonts.regular, ...u.type.md, color: u.muted },
  ink: { color: u.fg },
  tabInner: { flexDirection: "row" as const, alignItems: "center" as const, gap: u.space.xs },
  tabCount: { ...u.fonts.regular, ...u.type.sm, color: u.muted, backgroundColor: u.raise, paddingHorizontal: u.space.xs, fontVariant: ["tabular-nums" as const] },
  tabLine: { position: "absolute" as const, left: 0, right: 0, bottom: 0, height: lineIndicator, backgroundColor: u.fg },
  pressed: { opacity: u.pressedOpacity },
});

export type TextTab<T extends string> = { id: T; label: string; count?: number };

export function TextTabs<T extends string>({ tabs, current, onChange, testID }: { tabs: readonly TextTab<T>[]; current: T; onChange: (t: T) => void; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.tabs} accessibilityRole="tablist" testID={testID}>
      {tabs.map((t) => {
        const on = t.id === current;
        return (
          <Pressable
            key={t.id}
            testID={testID ? `${testID}-${t.id}` : undefined}
            accessibilityRole="tab"
            aria-selected={on}
            onPress={() => onChange(t.id)}
            style={({ pressed }) => [s.tab, pressed && s.pressed]}
          >
            <View style={s.tabInner}>
              <Text style={[s.tabText, on && s.ink]}>{t.label}</Text>
              {t.count === undefined ? null : (
                <Text style={s.tabCount} testID={testID ? `${testID}-${t.id}-count` : undefined}>
                  {t.count}
                </Text>
              )}
            </View>
            {on ? <View style={s.tabLine} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}
