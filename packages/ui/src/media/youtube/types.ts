/**
 * The one interface of the YouTube player. Implementations are picked by file extension:
 * YouTubePlayer.web.tsx (an iframe driven by the IFrame Player API) and YouTubePlayer.native.tsx (the same
 * API inside react-native-webview). Both render FakeYouTubePlayer under Jest and when the app's `fake()`
 * says so (a web test hook).
 */

export type PlayerState = "unstarted" | "playing" | "paused" | "buffering" | "ended";
/** A YouTube player error code (2, 5, 100, 101, 150, 153, ...) or "offline" when the player could not load. */
export type PlayerErrorCode = number | "offline";

export type YouTubePlayerProps = {
  videoId: string;
  startSec: number;
  endSec: number;
  /** Where to start; the caller has already clamped it into the part. */
  resumeSec?: number;
  onReady?: () => void;
  /** About every 500 ms while playing, and on every state change. */
  onTick: (t: { positionSec: number; state: PlayerState; /** Fake player only: its virtual clock; else the receiver uses Date.now(). */ atMs?: number }) => void;
  onEnded?: () => void;
  onError?: (code: PlayerErrorCode) => void;
  testID?: string;
};

export type YouTubePlayerHandle = {
  play(): void;
  pause(): void;
  seekTo(sec: number): void;
};

/** YouTube's IFrame API player states (YT.PlayerState). */
export const YT_STATE: Record<number, PlayerState> = { [-1]: "unstarted", 0: "ended", 1: "playing", 2: "paused", 3: "buffering", 5: "unstarted" };

export const POLL_MS = 500;
/** No ready event in this long means the player could not load (no connection). */
export const LOAD_TIMEOUT_MS = 15_000;

export type YouTubeConfig = {
  /**
   * The https origin the native player page claims (WebView `baseUrl`, the player's `origin` and
   * `widget_referrer`). YouTube refuses embeds with no valid Referer (error 153); its guidance for apps is
   * an identifier of the app, so use the iOS bundle id written as an https origin.
   */
  origin: string;
  /** Use the fake player (besides Jest, where it always is): e.g. a `?ytfake=1` web test hook. */
  fake?: () => boolean;
  /** Within this many seconds of the end, play starts the part again from its start (default 3). */
  endToleranceSec?: number;
  /** Name of the global that drives the fake player in tests (default `__YT__`). */
  testGlobal?: string;
};

let config: Required<YouTubeConfig> = { origin: "https://localhost", fake: () => false, endToleranceSec: 3, testGlobal: "__YT__" };

/** Called once at start-up by an app that shows YouTube videos. */
export function configureYouTube(c: YouTubeConfig): void {
  config = { ...config, ...c };
}
export const youtubeConfig = (): Readonly<Required<YouTubeConfig>> => config;

/** The fake player is used under Jest and when the app's `fake()` says so (the test build cannot reach youtube.com). */
export function fakePlayerEnabled(): boolean {
  if (typeof process !== "undefined" && process.env.JEST_WORKER_ID) return true;
  return config.fake();
}
