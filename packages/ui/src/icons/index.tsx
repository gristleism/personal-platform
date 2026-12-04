import { Circle, Path, Rect, Svg, Text as SvgText } from "react-native-svg";
import { iconNumber, iconSize, iconStroke } from "../theme/tokens";
import { useUnitTheme } from "../theme";

/**
 * Drawn icons (no icon font): monochrome SVG on a 24-unit grid, square ends, in the text colour of the
 * surface unless `color` says otherwise (the inverted fill of a primary button, text over media).
 * Icons are decoration: the button around them (IconButton) carries the label.
 *
 * A separate entry (`@platform/ui/icons`) because it needs `react-native-svg`, which an app installs
 * only when it draws icons.
 *
 *   play pause back15 forward30 close podcast   player and sheet controls (Marginalia)
 *   plus check chevronLeft chevronRight          add, done, back, open
 *   spacious dense cards list                   display switch shapes (2 columns, 3 columns, cards, rows)
 */
export type IconName =
  | "play"
  | "pause"
  | "back15"
  | "forward30"
  | "close"
  | "podcast"
  | "plus"
  | "check"
  | "chevronLeft"
  | "chevronRight"
  | "spacious"
  | "dense"
  | "cards"
  | "list";

export const ICON_NAMES: readonly IconName[] = ["play", "pause", "back15", "forward30", "close", "podcast", "plus", "check", "chevronLeft", "chevronRight", "spacious", "dense", "cards", "list"];

export function Icon({ name, size = iconSize, color, testID }: { name: IconName; size?: number; color?: string; testID?: string }) {
  const u = useUnitTheme();
  const c = color ?? u.fg;
  const sw = iconStroke;
  const line = { stroke: c, strokeWidth: sw, fill: "none", strokeLinecap: "square" as const };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden accessible={false} pointerEvents="none" testID={testID}>
      {name === "play" ? <Path d="M7 4.5v15L19.5 12z" fill={c} /> : null}
      {name === "pause" ? (
        <>
          <Rect x={6} y={4.5} width={4} height={15} fill={c} />
          <Rect x={14} y={4.5} width={4} height={15} fill={c} />
        </>
      ) : null}
      {name === "back15" || name === "forward30" ? (
        <>
          {/* An open circle with an arrowhead at the top: anticlockwise for back, clockwise for forward. */}
          <Path d={name === "back15" ? "M12 4 A8.5 8.5 0 1 1 4.6 8.3" : "M12 4 A8.5 8.5 0 1 0 19.4 8.3"} {...line} />
          <Path d={name === "back15" ? "M14.5 1.5 L12 4 L14.5 6.5" : "M9.5 1.5 L12 4 L9.5 6.5"} {...line} />
          <SvgText x={12} y={15.6} fill={c} fontSize={iconNumber} fontFamily={u.fonts.regular.fontFamily} textAnchor="middle">
            {name === "back15" ? "15" : "30"}
          </SvgText>
        </>
      ) : null}
      {name === "close" ? <Path d="M6 6 L18 18 M18 6 L6 18" stroke={c} strokeWidth={sw} strokeLinecap="square" /> : null}
      {name === "podcast" ? (
        <>
          {/* A source with two arcs on each side: the usual podcast mark. */}
          <Circle cx={12} cy={11} r={2} fill={c} />
          <Path d="M12 13 V21" stroke={c} strokeWidth={sw} />
          <Path d="M8.5 14.5 A5 5 0 1 1 15.5 14.5" stroke={c} strokeWidth={sw} fill="none" />
          <Path d="M5.6 17.4 A9 9 0 1 1 18.4 17.4" stroke={c} strokeWidth={sw} fill="none" />
        </>
      ) : null}
      {name === "plus" ? <Path d="M12 5 V19 M5 12 H19" {...line} /> : null}
      {name === "check" ? <Path d="M5 12.5 L10 17.5 L19 6.5" {...line} /> : null}
      {name === "chevronLeft" ? <Path d="M15 5 L8 12 L15 19" {...line} /> : null}
      {name === "chevronRight" ? <Path d="M9 5 L16 12 L9 19" {...line} /> : null}
      {name === "spacious" ? (
        <>
          <Rect x={3} y={3} width={8} height={8} fill={c} />
          <Rect x={13} y={3} width={8} height={8} fill={c} />
          <Rect x={3} y={13} width={8} height={8} fill={c} />
          <Rect x={13} y={13} width={8} height={8} fill={c} />
        </>
      ) : null}
      {name === "dense" ? [3, 10, 17].flatMap((y) => [3, 10, 17].map((x) => <Rect key={`${x}.${y}`} x={x} y={y} width={5} height={5} fill={c} />)) : null}
      {name === "cards" ? (
        <>
          <Rect x={3} y={3} width={18} height={8} fill={c} />
          <Rect x={3} y={13} width={18} height={8} fill={c} />
        </>
      ) : null}
      {name === "list" ? <Path d="M3 5 H21 M3 12 H21 M3 19 H21" stroke={c} strokeWidth={sw} strokeLinecap="square" /> : null}
    </Svg>
  );
}
