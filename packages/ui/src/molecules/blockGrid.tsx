import { Children, type ReactNode } from "react";
import { Text, View } from "react-native";
import { useStyles, useUnitTheme, type UnitTheme } from "../theme";
import { denseGap, gaugeHeight, tileBorder } from "../theme/tokens";

/**
 * Blocks, after are.na: one square cell for anything. A picture fills it (the app passes its own image
 * element, so it keeps its own image loader and cache); anything without a picture is a text tile, its
 * words centred inside a 2 px border. Grids lay blocks out two (Spacious) or three (Dense, edge to
 * edge) to a row; a strip previews up to four things in a card or a row.
 */

const makeStyles = (u: UnitTheme) => ({
  square: { aspectRatio: 1, backgroundColor: u.raise, borderRadius: u.radius, overflow: "hidden" as const },
  tile: {
    aspectRatio: 1,
    borderWidth: tileBorder,
    borderColor: u.line,
    borderRadius: u.radius,
    padding: u.space.md,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    gap: u.space.xs,
  },
  tileTight: { padding: 0 },
  tileSmall: { aspectRatio: 1, borderWidth: u.hairline, borderColor: u.line, borderRadius: u.radius, padding: u.space.xs, backgroundColor: u.bg },
  tileText: { ...u.fonts.regular, ...u.type.md, color: u.fg, textAlign: "center" as const },
  tileTextSm: { ...u.fonts.regular, ...u.type.sm, color: u.fg, textAlign: "center" as const },
  tileMeta: { ...u.fonts.regular, ...u.type.sm, color: u.muted, textAlign: "center" as const },
  stripText: { ...u.fonts.regular, ...u.type.sm, color: u.fg },
  row: { flexDirection: "row" as const },
  cell: { flex: 1, minWidth: 0 },
  strip: { flexDirection: "row" as const, gap: u.space.xs },
  track: { height: gaugeHeight, backgroundColor: u.line, flexDirection: "row" as const },
  gaugeFill: { backgroundColor: u.fg },
  caption: { alignItems: "center" as const, gap: u.space.xs },
  captionTitle: { ...u.fonts.regular, ...u.type.sm, color: u.fg, textAlign: "center" as const },
  captionMeta: { ...u.fonts.regular, ...u.type.sm, color: u.muted, textAlign: "center" as const },
  dim: { opacity: u.pressedOpacity },
});

/**
 * A picture filling a square: pass the app's image element styled to fill it
 * (`style={StyleSheet.absoluteFill}`, cover). Decoration: the block around it carries the words.
 */
export function PictureBlock({ children, testID }: { children: ReactNode; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.square} testID={testID}>
      {children}
    </View>
  );
}

/** Words centred in a bordered square: a block with no picture. `small` for dense grids. */
export function TextTile({ text, meta, small, testID }: { text: string; meta?: string; small?: boolean; testID?: string }) {
  const s = useStyles(makeStyles);
  return (
    <View style={[s.tile, small && s.tileTight]} testID={testID}>
      <Text style={small ? s.tileTextSm : s.tileText} numberOfLines={small ? 4 : 6}>
        {text}
      </Text>
      {meta && !small ? <Text style={s.tileMeta}>{meta}</Text> : null}
    </View>
  );
}

/** A picture if there is one, else a text tile with the words. */
export function Block({ picture, text, meta, small, testID }: { picture?: ReactNode; text: string; meta?: string; small?: boolean; testID?: string }) {
  return picture ? <PictureBlock testID={testID}>{picture}</PictureBlock> : <TextTile text={text} meta={meta} small={small} testID={testID} />;
}

/** Progress under (or over the foot of) a block: a 3 pt track with the done part in ink. */
export function BlockGauge({ fraction }: { fraction: number }) {
  const s = useStyles(makeStyles);
  const f = Math.min(1, Math.max(0, fraction));
  return (
    <View style={s.track} aria-hidden>
      <View style={[s.gaugeFill, { flex: f }]} />
      <View style={{ flex: 1 - f }} />
    </View>
  );
}

/** Title and grey lines under a block, centred. */
export function BlockCaption({ title, lines }: { title?: string; lines: string[] }) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.caption}>
      {title ? <Text style={s.captionTitle}>{title}</Text> : null}
      {lines.filter(Boolean).map((l) => (
        <Text key={l} style={s.captionMeta}>
          {l}
        </Text>
      ))}
    </View>
  );
}

export type GridDensity = "spacious" | "dense";

/**
 * Children laid out `columns` to a row; the last row is filled with empty cells so every block keeps its
 * width. `density` gives the are.na spacing: "spacious" (2 columns, 16 between, 24 between rows) or
 * "dense" (3 columns edge to edge, 2 apart); `columns`, `gap` and `rowGap` override it.
 */
export function BlockGrid({
  density,
  columns,
  gap,
  rowGap,
  children,
  testID,
}: {
  density?: GridDensity;
  columns?: number;
  gap?: number;
  rowGap?: number;
  children: ReactNode;
  testID?: string;
}) {
  const s = useStyles(makeStyles);
  const u = useUnitTheme();
  const dense = density === "dense";
  const cols = columns ?? (dense ? 3 : 2);
  const colGap = gap ?? (dense ? denseGap : u.space.lg);
  const between = rowGap ?? gap ?? (dense ? denseGap : u.space.xl);
  const items = Children.toArray(children);
  const rows: ReactNode[][] = [];
  for (let i = 0; i < items.length; i += cols) rows.push(items.slice(i, i + cols));
  return (
    <View style={{ gap: between }} testID={testID}>
      {rows.map((row, r) => (
        <View key={r} style={[s.row, { gap: colGap }]}>
          {row.map((c, i) => (
            <View key={i} style={s.cell}>
              {c}
            </View>
          ))}
          {Array.from({ length: cols - row.length }, (_, i) => (
            <View key={`pad${i}`} style={s.cell} />
          ))}
        </View>
      ))}
    </View>
  );
}

export type StripItem = { key: string; label: string; picture?: ReactNode };

/** Up to four things as small blocks (a card, a day). Read as one picture: "<label>: a, b, c". */
export function BlockStrip({ items, dim, label = "Posts", testID }: { items: StripItem[]; dim?: boolean; label?: string; testID?: string }) {
  const s = useStyles(makeStyles);
  if (!items.length) return null;
  const cells = [...items.slice(0, 4), ...Array.from({ length: Math.max(0, 4 - items.length) }, () => null)];
  return (
    <View style={[s.strip, dim && s.dim]} accessibilityRole="image" accessibilityLabel={`${label}: ${items.map((b) => b.label).join(", ")}`} testID={testID}>
      {cells.map((b, i) => (
        <View key={b?.key ?? `empty${i}`} style={s.cell}>
          {b?.picture ? (
            <PictureBlock>{b.picture}</PictureBlock>
          ) : b ? (
            <View style={s.tileSmall}>
              <Text style={s.stripText} numberOfLines={3}>
                {b.label}
              </Text>
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}
