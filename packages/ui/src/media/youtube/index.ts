/**
 * The YouTube player (YouTube's own player and controls, as its terms require): an iframe on web, a
 * react-native-webview page on native (optional peer), a deterministic fake under Jest and in web tests.
 * Call `configureYouTube({origin, fake?, testGlobal?})` once at start-up. `claimPlayback` keeps one video
 * playing at a time.
 */
export { YouTubePlayer } from "./YouTubePlayer";
export { FakeYouTubePlayer } from "./FakeYouTubePlayer";
export { embedUrl, IFRAME_API_URL, playerHtml } from "./embedUrl";
export { claimPlayback, releasePlayback, _playbackHolder } from "./playback";
export { useLatest } from "./useLatest";
export * from "./types";
