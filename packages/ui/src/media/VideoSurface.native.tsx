import { useEffect } from "react";
import { StyleSheet } from "react-native";
import { bindExpoPlayer, type ExpoPlayerLike } from "./clock";
import type { VideoSurfaceProps } from "./types";

/**
 * The picture of a video on iOS and Android: expo-video's `useVideoPlayer` + `VideoView` without native
 * controls (the player draws its own), filling its parent and letting taps through. The player's events
 * drive the clock through `bindExpoPlayer`. Needs `expo-video` in the app.
 */
export function VideoSurface({ source, clock, testID }: VideoSurfaceProps) {
  // Required here, not at module level, so the web bundle and Jest never load the native module.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useVideoPlayer, VideoView } = require("expo-video") as typeof import("expo-video");
  const player = useVideoPlayer(source, (p) => {
    p.loop = false;
  });
  useEffect(() => bindExpoPlayer(player as unknown as ExpoPlayerLike, clock), [player, clock]);
  return <VideoView player={player} nativeControls={false} contentFit="contain" style={StyleSheet.absoluteFill} pointerEvents="none" testID={testID} />;
}
