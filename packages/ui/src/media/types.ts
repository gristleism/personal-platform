import type { PlayerClock } from "./clock";

/** Where a video comes from: a URL, or a URL with request headers (a bearer token; native only). */
export type MediaSourceLike = string | { uri: string; headers?: Record<string, string> };

export type VideoSurfaceProps = {
  source: MediaSourceLike;
  /** The clock the surface connects the player to (`playerClock()`). */
  clock: PlayerClock;
  testID?: string;
};
