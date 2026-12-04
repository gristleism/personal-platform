import type { ReactNode } from "react";
import { Image, Pressable, Text, View, type ImageSourcePropType } from "react-native";
import { TextAction, type TextActionProps } from "../atoms/textAction";
import { useStyles, type UnitTheme } from "../theme";

/**
 * Block layout, matched to the are.na reference: small section labels with a count, one
 * raised card per thing (title + status, subtitle, segment bar, a strip of square tiles, a
 * footer with one underlined action). The top bar and tab bar are in ../layout, chips and
 * the text action in ../atoms.
 * Every value comes from the theme; nothing here is app specific.
 */

const makeStyles = (u: UnitTheme) => ({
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
  pressed: { opacity: u.pressedOpacity },
});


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
  action?: TextActionProps;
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



