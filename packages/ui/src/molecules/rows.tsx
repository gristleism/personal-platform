import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { useStyles, type UnitTheme } from "../theme";

/**
 * Lists and tables (Marginalia's navigation pages, NAV.md "Three tap styles"): a filled row is one tap
 * target that opens something (tap style 1); a label/value table shows fixed values; a two-line entry
 * names a fixed thing; a note is a quiet line (an empty list, a note under a table).
 */

const makeStyles = (u: UnitTheme) => ({
  rows: { gap: u.space.xs },
  row: {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: u.space.md,
    minHeight: u.optionHeight,
    paddingVertical: u.space.md,
    paddingHorizontal: u.space.lg,
    backgroundColor: u.raise,
    borderRadius: u.radius,
  },
  rowMain: { flex: 1, minWidth: 0, gap: u.space.xs },
  rowTitle: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  rowMeta: { ...u.fonts.regular, ...u.type.sm, color: u.muted },
  rowSide: { ...u.fonts.regular, ...u.type.sm, color: u.muted, textAlign: "right" as const, fontVariant: ["tabular-nums" as const] },
  ink: { color: u.fg },
  off: { color: u.muted },
  pressed: { opacity: u.pressedOpacity },
  kvRow: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "baseline" as const, gap: u.space.lg, paddingVertical: u.space.xs },
  kvKey: { ...u.fonts.regular, ...u.type.sm, color: u.muted, flexShrink: 0 },
  kvValue: { ...u.fonts.regular, ...u.type.sm, color: u.fg, textAlign: "right" as const, flexShrink: 1, fontVariant: ["tabular-nums" as const] },
  stacked: { paddingVertical: u.space.sm, gap: u.space.xs },
  note: { ...u.fonts.regular, ...u.type.sm, color: u.muted, paddingVertical: u.space.sm },
});

/** A list of filled rows, `xs` apart. */
export function Rows({ children, testID }: { children: ReactNode; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.rows} testID={testID}>
      {children}
    </View>
  );
}

/**
 * A filled row, one tap target (Marginalia's `FilledRow`). `meta` lines sit under the title, `children`
 * between the first and the rest (a segment bar), `side` at the right ("Current", a value, "Open").
 * `sideInk` (or `current`) draws the side in the text colour; `muted` draws a paused row.
 */
export function ListRow({
  title,
  meta = [],
  side,
  sideInk,
  muted,
  current,
  onPress,
  testID,
  accessibilityLabel,
  children,
}: {
  title: string;
  meta?: string[];
  side?: string;
  sideInk?: boolean;
  muted?: boolean;
  current?: boolean;
  onPress: () => void;
  testID?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
}) {
  const s = useStyles(makeStyles);
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: current }}
      style={({ pressed }) => [s.row, pressed && s.pressed]}
    >
      <View style={s.rowMain}>
        <Text style={[s.rowTitle, muted && s.off]}>{title}</Text>
        {meta[0] ? <Text style={s.rowMeta}>{meta[0]}</Text> : null}
        {children}
        {meta.slice(1).map((m) => (
          <Text key={m} style={s.rowMeta}>
            {m}
          </Text>
        ))}
      </View>
      {side ? <Text style={[s.rowSide, (sideInk || current) && !muted && s.ink]}>{side}</Text> : null}
    </Pressable>
  );
}

/** A table of fixed values: muted label at the left, value at the right (tabular figures). */
export function KeyValues({ rows, testID }: { rows: [string, string][]; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View testID={testID}>
      {rows.map(([k, v]) => (
        <View key={k} style={s.kvRow}>
          <Text style={s.kvKey}>{k}</Text>
          <Text style={s.kvValue}>{v}</Text>
        </View>
      ))}
    </View>
  );
}

/** A fixed two-line entry: the name in ink, one muted line under it. */
export function Stacked({ title, meta, testID }: { title: string; meta: string; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.stacked} testID={testID}>
      <Text style={s.rowTitle}>{title}</Text>
      <Text style={s.rowMeta}>{meta}</Text>
    </View>
  );
}

/** A quiet line of small text (an empty list, a note under a table). */
export function Note({ children, testID }: { children: ReactNode; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <Text style={s.note} testID={testID}>
      {children}
    </Text>
  );
}
