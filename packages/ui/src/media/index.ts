/**
 * @platform/ui/media: the players' generic parts (DESIGN.md phase 5).
 *
 *   ProgressBar fraction media?        a read-only progress line (`media`: the players' thicker track)
 *   Scrubber fraction onSeek label     tap or drag to seek; screen readers step it (`onStep`)
 *   Gauge fraction time label          a media track beside its timecode
 *   playerClock / Clock                one state for whatever plays; bindMediaElement (web), bindExpoPlayer
 *   trackPlayback                      play / pause / completed from a clock
 *   VideoSurface source clock          the picture: HTML <video> on web, expo-video on native
 *   FakeMediaElement, FakeExpoPlayer   test doubles for the two real players
 *   AudioEngine, createFakeEngine      one audio file at a time (the real one: `@platform/ui/media/expo-audio`)
 *
 * Optional peers: `expo-video` (VideoSurface on native), `expo-audio` (`@platform/ui/media/expo-audio`).
 */
export { Gauge, ProgressBar, Scrubber } from "./progress";
export * from "./clock";
export { FakeExpoPlayer, FakeMediaElement } from "./fakeMedia";
export { VideoSurface } from "./VideoSurface";
export type { MediaSourceLike, VideoSurfaceProps } from "./types";
export * from "./audio";
