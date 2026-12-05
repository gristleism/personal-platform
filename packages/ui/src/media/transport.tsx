import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Stack } from "../atoms/buttons";
import { Meta } from "../atoms/text";
import { Icon, type IconName } from "../icons";
import { useStyles, useUnitTheme, type UnitTheme } from "../theme";
import { player } from "../theme/tokens";
import { ProgressBar, Scrubber } from "./progress";
import { formatClock, fractionOf, remainingClock } from "./time";

/**
 * The audio player's look (Marginalia's podcast player): the transport (scrubber with a round playhead,
 * elapsed and time left, then back 15, the play / pause square and forward 30) and the dock (a raised panel
 * with the progress along its top, artwork, title, subtitle and time, play / pause and forward 30). Both are
 * drawn from plain props: the app's player store says what is playing and does the seeking.
 */

const makeStyles = (u: UnitTheme) => ({
  times: { flexDirection: "row" as const, justifyContent: "space-between" as const },
  clock: { fontVariant: ["tabular-nums" as const] },
  // Transport: back 15, the play / pause square, forward 30, centred, icons only.
  transport: { flexDirection: "row" as const, alignItems: "center" as const, justifyContent: "center" as const, gap: u.space.xxl },
  iconButton: { minWidth: u.touch, minHeight: u.touch, alignItems: "center" as const, justifyContent: "center" as const },
  playButton: { width: player.playButton, height: player.playButton, alignItems: "center" as const, justifyContent: "center" as const, backgroundColor: u.accent, borderRadius: u.radius },
  playButtonCompact: { width: player.playButtonCompact, height: player.playButtonCompact },
  // The compact transport (a player sheet): one row, a slot at each side, the three icons in the middle.
  compactRow: { flexDirection: "row" as const, alignItems: "center" as const },
  compactSide: { flex: 1, minWidth: 0, flexDirection: "row" as const },
  compactRight: { justifyContent: "flex-end" as const },
  compactMiddle: { flexDirection: "row" as const, alignItems: "center" as const, gap: u.space.lg },
  // The dock: the progress bar edge to edge along the panel's top (its unplayed part visible), then one 44 pt row.
  mini: { backgroundColor: u.raise },
  miniRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: u.space.md, paddingHorizontal: u.gutter, paddingVertical: u.space.xs },
  miniOpen: { flex: 1, minWidth: 0, minHeight: u.touch, flexDirection: "row" as const, alignItems: "center" as const, gap: u.space.md },
  miniText: { flex: 1, minWidth: 0 },
  miniTitle: { ...u.fonts.regular, ...u.type.md, color: u.fg },
  miniMeta: { flexDirection: "row" as const, gap: u.space.sm },
  miniShow: { flex: 1, minWidth: 0 },
  pressed: { opacity: u.pressedOpacity },
});

/** A drawn icon as a 44 pt control; `primary` is the play / pause square (`compact`: the smaller one). */
export function PlayerButton({
  name,
  label,
  size,
  onPress,
  testID,
  primary,
  compact,
}: {
  name: IconName;
  label: string;
  size?: number;
  onPress: () => void;
  testID?: string;
  primary?: boolean;
  compact?: boolean;
}) {
  const s = useStyles(makeStyles);
  const u = useUnitTheme();
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [primary ? s.playButton : s.iconButton, primary && compact && s.playButtonCompact, pressed && s.pressed]}
    >
      <Icon name={name} size={size ?? player.icon.md} color={primary ? u.bg : undefined} />
    </Pressable>
  );
}

/** Words the transport and the dock show; every one has a default. */
export type PlayerWords = { back: string; forward: string; finished: string; loading: string };
export const PLAYER_WORDS: PlayerWords = { back: "Back 15 seconds", forward: "Forward 30 seconds", finished: "Finished", loading: "Loading" };

/**
 * The player's controls. `testID` prefixes the parts (`-scrubber`, `-position`, `-remaining`, `-back`, `-play`,
 * `-forward`, `-error`). `compact` draws the smaller play square with `left` and `right` beside the icons on one
 * row. `onSkip(-15 | 30)` for the two icons and screen readers' steps; `onSeek(sec)` for the scrubber.
 */
export function Transport({
  position,
  duration,
  playing,
  playLabel,
  scrubberLabel,
  finished,
  error,
  buffering,
  onToggle,
  onSeek,
  onSkip,
  compact,
  left,
  right,
  testID,
  words = PLAYER_WORDS,
}: {
  position: number;
  duration: number;
  playing: boolean;
  /** The play / pause control's name ("Play", "Pause", "Resume"...). */
  playLabel: string;
  scrubberLabel: string;
  finished?: boolean;
  /** Shown under the controls when playback failed. */
  error?: string | null;
  buffering?: boolean;
  onToggle: () => void;
  onSeek: (sec: number) => void;
  onSkip: (deltaSec: number) => void;
  compact?: boolean;
  left?: ReactNode;
  right?: ReactNode;
  testID: string;
  words?: PlayerWords;
}) {
  const s = useStyles(makeStyles);
  const id = testID;
  const remaining = finished ? words.finished : duration > 0 ? remainingClock(position, duration) : "";
  const icons = (
    <>
      <PlayerButton name="back15" label={words.back} testID={`${id}-back`} onPress={() => onSkip(-15)} />
      <PlayerButton primary compact={compact} name={playing ? "pause" : "play"} label={playLabel} testID={`${id}-play`} onPress={onToggle} />
      <PlayerButton name="forward30" label={words.forward} testID={`${id}-forward`} onPress={() => onSkip(30)} />
    </>
  );
  return (
    <Stack gap="sm">
      <View>
        <Scrubber
          media
          testID={`${id}-scrubber`}
          label={scrubberLabel}
          valueText={`${formatClock(position)} of ${formatClock(duration)}`}
          fraction={fractionOf(position, duration)}
          onSeek={(f) => onSeek(f * duration)}
          onStep={(dir) => onSkip(dir > 0 ? 30 : -15)}
          disabled={!(duration > 0)}
        />
        <View style={s.times}>
          <Meta testID={`${id}-position`} style={s.clock}>
            {formatClock(position)}
          </Meta>
          <Meta testID={`${id}-remaining`} style={s.clock}>
            {remaining}
          </Meta>
        </View>
      </View>
      {compact ? (
        <View style={s.compactRow}>
          <View style={s.compactSide}>{left}</View>
          <View style={s.compactMiddle}>{icons}</View>
          <View style={[s.compactSide, s.compactRight]}>{right}</View>
        </View>
      ) : (
        <View style={s.transport}>{icons}</View>
      )}
      {error ? <Meta testID={`${id}-error`}>{error}</Meta> : buffering ? <Meta>{words.loading}</Meta> : null}
    </Stack>
  );
}

/**
 * The dock over the tab bar while something is loaded: progress along its top, then artwork, title, subtitle
 * and `status` (a timecode, "Loading", ...), which open the full player, and play / pause and forward 30.
 * Ids: `testID` (default `mini-player`) plus `-progress`, `-open`, `-title`, `-status`, `-play`, `-forward`.
 */
export function PlayerDock({
  title,
  subtitle,
  status,
  fraction,
  art,
  playing,
  playLabel,
  onOpen,
  onToggle,
  onForward,
  openLabel = "Open the player",
  playedLabel = "Played",
  testID = "mini-player",
  words = PLAYER_WORDS,
}: {
  title: string;
  subtitle?: string;
  status: string;
  fraction: number;
  /** The artwork, drawn by the app (an image, or a placeholder). */
  art?: ReactNode;
  playing: boolean;
  /** The play / pause control's name, e.g. "Pause <title>". */
  playLabel: string;
  onOpen: () => void;
  onToggle: () => void;
  onForward: () => void;
  openLabel?: string;
  playedLabel?: string;
  testID?: string;
  words?: PlayerWords;
}) {
  const s = useStyles(makeStyles);
  return (
    <View style={s.mini} testID={testID}>
      <ProgressBar media fraction={fraction} label={playedLabel} testID={`${testID}-progress`} />
      <View style={s.miniRow}>
        <Pressable
          style={({ pressed }) => [s.miniOpen, pressed && s.pressed]}
          testID={`${testID}-open`}
          accessibilityRole="button"
          accessibilityLabel={`${[title, subtitle, status].filter(Boolean).join(", ")}. ${openLabel}`}
          onPress={onOpen}
        >
          {art}
          <View style={s.miniText}>
            <Text style={s.miniTitle} numberOfLines={1} testID={`${testID}-title`}>
              {title}
            </Text>
            <View style={s.miniMeta}>
              <Meta numberOfLines={1} style={s.miniShow}>
                {subtitle}
              </Meta>
              <Meta numberOfLines={1} style={s.clock} testID={`${testID}-status`}>
                {status}
              </Meta>
            </View>
          </View>
        </Pressable>
        <PlayerButton name={playing ? "pause" : "play"} label={playLabel} testID={`${testID}-play`} onPress={onToggle} />
        <PlayerButton name="forward30" label={words.forward} testID={`${testID}-forward`} onPress={onForward} />
      </View>
    </View>
  );
}
