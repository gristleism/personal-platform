import type { ReactNode } from "react";
import { Image, Platform, Pressable, Text, View, type ImageSourcePropType } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

/**
 * Block layout, matched to the are.na reference as Marginalia's Topics screen uses it:
 * a plain top bar over a hairline, small section labels with a count, one raised card per
 * thing (title + status, subtitle, segment bar, a strip of square tiles, a footer with one
 * underlined action), chips for quick picks and a text tab bar with an underline.
 * Every value comes from the theme; nothing here is app specific.
 */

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
  label: {
    flexDirection: "row" as const,
    justifyContent: "space-between" as const,
    paddingTop: u.space.md,
    paddingBottom: u.space.sm,
    borderBottomWidth: u.hairline,
    borderColor: u.line,
  },
  labelText: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  card: { backgroundColor: u.raise, padding: u.space.lg, gap: u.space.md, borderRadius: u.radius },
  cardHead: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "baseline" as const, gap: u.space.md },
  cardTitle: { ...u.fonts.regular, ...u.type.md, color: u.fg, flexShrink: 1 },
  small: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  smallFg: { color: u.fg },
  footer: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "center" as const, gap: u.space.md },
  footerMeta: { ...u.fonts.regular, ...u.type.sm, color: u.fg, flexShrink: 1 },
  action: { minHeight: u.touch, justifyContent: "center" as const },
  actionText: {
    ...u.fonts.regular,
    ...u.type.sm,
    color: u.fg,
    textDecorationLine: "underline" as const,
    textDecorationColor: u.fg,
    ...(Platform.OS === "web" ? ({ textUnderlineOffset: u.underlineOffset } as object) : {}),
  },
  segRow: { flexDirection: "row" as const, gap: u.space.xs },
  seg: { flex: 1, height: u.segmentHeight, backgroundColor: u.line },
  segDone: { backgroundColor: u.fg },
  segCurrent: { backgroundColor: "transparent", borderWidth: u.hairline, borderColor: u.fg },
  strip: { flexDirection: "row" as const, gap: u.space.xs },
  tile: {
    flex: 1,
    aspectRatio: 1,
    borderWidth: u.hairline,
    borderColor: u.line,
    backgroundColor: u.bg,
    padding: u.space.sm,
    gap: u.space.xs,
    overflow: "hidden" as const,
  },
  tileEmpty: { flex: 1, aspectRatio: 1 },
  tileMedia: { backgroundColor: u.line, justifyContent: "flex-end" as const },
  tileOn: { backgroundColor: u.fg, borderColor: u.fg },
  tileDim: { backgroundColor: "transparent" },
  tileImage: { position: "absolute" as const, top: 0, left: 0, right: 0, bottom: 0 },
  tileText: { ...u.fonts.regular, ...u.type.sm, color: u.fg },
  tileTextMuted: { color: u.muted },
  tileTextOn: { color: u.bg },
  tileTextMedia: { color: u.onMedia },
  tileScrim: { backgroundColor: u.scrim, paddingHorizontal: u.space.xs },
  chips: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: u.space.xs },
  chip: {
    minHeight: u.touch,
    paddingHorizontal: u.space.md,
    justifyContent: "center" as const,
    borderWidth: u.hairline,
    borderColor: u.line,
  },
  chipOn: { backgroundColor: u.fg, borderColor: u.fg },
  tabs: { flexDirection: "row" as const, borderTopWidth: u.hairline, borderColor: u.line, backgroundColor: u.bg },
  tab: { flex: 1, alignItems: "center" as const, justifyContent: "center" as const, minHeight: u.touch, paddingVertical: u.space.md },
  tabOn: { borderBottomWidth: u.tabIndicator, borderColor: u.fg },
  tabText: { ...u.fonts.regular, ...u.type.md, color: u.muted },
  tabTextOn: { color: u.fg },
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

/** A small muted label over a hairline that names a section; `count` on the right ("Peptides  3"). */
export function SectionLabel({ label, count, testID }: { label: string; count?: string | number; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.label} testID={testID}>
      <Text style={s.labelText} accessibilityRole="header">
        {label}
      </Text>
      {count !== undefined ? <Text style={s.labelText}>{String(count)}</Text> : null}
    </View>
  );
}

export type CardAction = { label: string; onPress: () => void; testID?: string };

/**
 * One raised block per thing (a topic, a session, an item). Head: title and a short status; then a
 * muted subtitle, any children (SegmentBar, TileStrip, rows) and a footer with a short line and one
 * underlined action. Never nest a card in a card.
 */
export function Card({
  title,
  status,
  subtitle,
  children,
  footer,
  action,
  testID,
}: {
  title: string;
  status?: string;
  subtitle?: string;
  children?: ReactNode;
  footer?: string;
  action?: CardAction;
  testID?: string;
}) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.card} testID={testID}>
      <View>
        <View style={s.cardHead}>
          <Text style={s.cardTitle}>{title}</Text>
          {status ? <Text style={s.small}>{status}</Text> : null}
        </View>
        {subtitle ? <Text style={s.small}>{subtitle}</Text> : null}
      </View>
      {children}
      {footer || action ? (
        <View style={s.footer}>
          <Text style={s.footerMeta}>{footer ?? ""}</Text>
          {action ? <TextAction {...action} /> : null}
        </View>
      ) : null}
    </View>
  );
}

/** A quiet underlined text action (13), 44pt tall: the one action in a card footer or a top bar. */
export function TextAction({ label, onPress, testID }: CardAction) {
  const s = useStyles(makeStyles);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [s.action, pressed && s.pressed]} testID={testID}>
      <Text style={s.actionText}>{label}</Text>
    </Pressable>
  );
}

export type Segment = "done" | "current" | "todo";

/** Progress through a few steps (days of a cycle, exercises, check-offs): filled, outlined current, empty. */
export function SegmentBar({ segments, accessibilityLabel, testID }: { segments: Segment[]; accessibilityLabel: string; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.segRow} accessible accessibilityRole="progressbar" accessibilityLabel={accessibilityLabel} testID={testID}>
      {segments.map((seg, i) => (
        <View key={i} style={[s.seg, seg === "done" && s.segDone, seg === "current" && s.segCurrent]} />
      ))}
    </View>
  );
}

/** A row of square tiles, `columns` wide (default 4); missing tiles leave the space empty so squares stay square. */
export function TileStrip({ children, columns = 4, testID }: { children: ReactNode; columns?: 3 | 4; testID?: string }) {
  const s = useStyles(makeStyles);
  const items = Array.isArray(children) ? children.filter(Boolean) : [children];
  const fill = Math.max(0, columns - items.length);
  return (
    <View style={s.strip} testID={testID}>
      {items.slice(0, columns)}
      {Array.from({ length: fill }, (_, i) => (
        <View key={`empty-${i}`} style={s.tileEmpty} />
      ))}
    </View>
  );
}

export type TileVariant = "text" | "media" | "on" | "dim";

/**
 * A square tile: a few short lines of 13px text. "text" (default) on the page colour with a hairline,
 * "media" on a picture (or the line colour while there is none) with the text at the bottom,
 * "on" filled (done / selected), "dim" muted (paused). With `onPress` it is a button.
 */
export function Tile({
  lines,
  variant = "text",
  image,
  onPress,
  selected,
  accessibilityLabel,
  testID,
}: {
  lines: string[];
  variant?: TileVariant;
  image?: ImageSourcePropType;
  onPress?: () => void;
  selected?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const s = useStyles(makeStyles);
  const on = variant === "on" || selected;
  const body = (
    <>
      {image ? <Image source={image} style={s.tileImage} resizeMode="cover" accessibilityIgnoresInvertColors /> : null}
      {lines.map((line, i) => (
        <Text
          key={i}
          numberOfLines={3}
          style={[
            s.tileText,
            variant === "dim" && s.tileTextMuted,
            on && s.tileTextOn,
            variant === "media" && image ? [s.tileTextMedia, s.tileScrim] : null,
            variant === "media" && !image ? s.tileTextMuted : null,
          ]}
        >
          {line}
        </Text>
      ))}
    </>
  );
  const style = [s.tile, variant === "media" && s.tileMedia, on && s.tileOn, variant === "dim" && s.tileDim];
  if (!onPress) {
    return (
      <View style={style} testID={testID} accessible accessibilityLabel={accessibilityLabel ?? lines.join(", ")}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? lines.join(", ")}
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => [...style, pressed && s.pressed]}
      testID={testID}
    >
      {body}
    </Pressable>
  );
}

/** A small toggle for quick picks ("Too easy", "Failed a set"). */
export function Chip({ label, selected, onPress, testID }: { label: string; selected?: boolean; onPress: () => void; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => [s.chip, selected && s.chipOn, pressed && s.pressed]}
      testID={testID}
    >
      <Text style={[s.labelText, s.smallFg, selected && s.tileTextOn]}>{label}</Text>
    </Pressable>
  );
}

/** A wrapping group of chips. */
export function Chips({ children, testID }: { children: ReactNode; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.chips} testID={testID}>
      {children}
    </View>
  );
}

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
