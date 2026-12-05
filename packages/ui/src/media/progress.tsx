import { useState } from "react";
import { Text, View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import { useStyles, type UnitTheme } from "../theme";
import { player, progressLine } from "../theme/tokens";

const makeStyles = (u: UnitTheme) => ({
  track: { height: progressLine, backgroundColor: u.line, borderRadius: u.radius, overflow: "hidden" as const },
  fill: { height: progressLine, backgroundColor: u.fg, borderRadius: u.radius },
  area: { minHeight: u.touch, justifyContent: "center" as const },
  thumb: {
    position: "absolute" as const,
    top: (u.touch - player.thumbHeight) / 2,
    width: player.thumbWidth,
    height: player.thumbHeight,
    marginLeft: -player.thumbWidth / 2,
    backgroundColor: u.fg,
    borderRadius: u.radius,
  },
  // The players' bar: a thicker track whose unplayed part is the text colour at low opacity, and a round head.
  mediaTrack: { height: player.trackHeight, overflow: "hidden" as const },
  mediaRest: { ...absoluteFill, backgroundColor: u.fg, opacity: player.trackOpacity },
  mediaFill: { height: player.trackHeight, backgroundColor: u.fg },
  head: {
    position: "absolute" as const,
    top: (u.touch - player.head) / 2,
    width: player.head,
    height: player.head,
    marginLeft: -player.head / 2,
    borderRadius: player.headRadius,
    backgroundColor: u.fg,
  },
  headActive: {
    top: (u.touch - player.headActive) / 2,
    width: player.headActive,
    height: player.headActive,
    marginLeft: -player.headActive / 2,
  },
});

const absoluteFill = { position: "absolute" as const, left: 0, right: 0, top: 0, bottom: 0 };

const clamp01 = (f: number) => (Number.isFinite(f) ? Math.max(0, Math.min(1, f)) : 0);

/**
 * A thin read-only progress line (track in the hairline colour, played part in the text colour).
 * `media`: the players' thicker bar, whose unplayed part stays visible on any surface.
 */
export function ProgressBar({ fraction, testID, label, media }: { fraction: number; testID?: string; label?: string; media?: boolean }) {
  const s = useStyles(makeStyles);
  return (
    <View
      style={media ? s.mediaTrack : s.track}
      testID={testID}
      accessibilityLabel={label}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamp01(fraction) * 100) }}
    >
      {media ? <View style={s.mediaRest} /> : null}
      <View style={[media ? s.mediaFill : s.fill, { width: `${clamp01(fraction) * 100}%` }]} />
    </View>
  );
}

/**
 * A scrub bar: the progress line with an upright bar as the play head on a 44pt touch area
 * (`media`: the players' thicker track and a round playhead that grows while dragged).
 * Tap or drag to move; `onSeek` gets the fraction 0..1 on release. Screen
 * readers adjust it in steps (`onStep(+1 | -1)`); `valueText` is read out.
 */
export function Scrubber({
  fraction,
  onSeek,
  onStep,
  label,
  valueText,
  testID,
  disabled,
  media,
}: {
  media?: boolean;
  fraction: number;
  onSeek: (fraction: number) => void;
  onStep?: (direction: 1 | -1) => void;
  label: string;
  valueText?: string;
  testID?: string;
  disabled?: boolean;
}) {
  const s = useStyles(makeStyles);
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const at = (e: GestureResponderEvent) => (width > 0 ? clamp01(e.nativeEvent.locationX / width) : 0);
  const shown = clamp01(drag ?? fraction);
  return (
    <View
      testID={testID}
      style={s.area}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={valueText ? { text: valueText } : { min: 0, max: 100, now: Math.round(shown * 100) }}
      // react-native-web maps the aria-* props, not accessibilityValue: a slider needs aria-valuenow.
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(shown * 100)}
      aria-valuetext={valueText}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => onStep?.(e.nativeEvent.actionName === "increment" ? 1 : -1)}
      onStartShouldSetResponder={() => !disabled}
      onMoveShouldSetResponder={() => !disabled}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => setDrag(at(e))}
      onResponderMove={(e) => setDrag(at(e))}
      onResponderRelease={(e) => {
        const f = at(e);
        setDrag(null);
        onSeek(f);
      }}
      onResponderTerminate={() => setDrag(null)}
    >
      <View style={media ? s.mediaTrack : s.track} pointerEvents="none">
        {media ? <View style={s.mediaRest} /> : null}
        <View style={[media ? s.mediaFill : s.fill, { width: `${shown * 100}%` }]} />
      </View>
      <View pointerEvents="none" testID={media && testID ? `${testID}-playhead` : undefined} style={[media ? s.head : s.thumb, media && drag !== null && s.headActive, { left: `${shown * 100}%` }]} />
    </View>
  );
}

const gaugeStyles = (u: UnitTheme) => ({
  row: { flexDirection: "row" as const, alignItems: "center" as const, gap: u.space.sm },
  track: { flex: 1, minWidth: 0 },
  time: { ...u.fonts.regular, ...u.type.sm, color: u.muted, fontVariant: ["tabular-nums" as const] },
});

/**
 * Progress as a gauge beside its timecode ("4:12 / 25:00"): the track shows
 * what the fill is a share of, so it never reads as a tab underline. The
 * dock and the units share it. The time is `${testID}-time`.
 */
export function Gauge({ fraction, time, label, testID }: { fraction: number; time: string; label: string; testID?: string }) {
  const s = useStyles(gaugeStyles);
  return (
    <View style={s.row} testID={testID}>
      <View style={s.track}>
        <ProgressBar media fraction={fraction} label={label} />
      </View>
      <Text style={s.time} numberOfLines={1} testID={testID ? `${testID}-time` : undefined}>
        {time}
      </Text>
    </View>
  );
}
