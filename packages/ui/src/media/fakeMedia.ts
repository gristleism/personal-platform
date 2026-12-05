import type { ExpoPlayerLike, MediaElementLike } from "./clock";

/**
 * Test doubles for the two real players (Jest only): an HTMLMediaElement that
 * fires the browser's events in the browser's order, and an expo-video
 * VideoPlayer with listeners. Nothing plays; `advance` / `finish` / `fail`
 * stand in for the media.
 */
export class FakeMediaElement implements MediaElementLike {
  currentTimeValue = 0;
  duration = Number.NaN;
  paused = true;
  ended = false;
  error: { code?: number; message?: string } | null = null;
  refusePlay = false;
  private ls = new Map<string, Set<() => void>>();
  get currentTime() {
    return this.currentTimeValue;
  }
  set currentTime(v: number) {
    this.currentTimeValue = v;
    this.ended = false;
    this.fire("seeked");
  }
  addEventListener(t: string, fn: () => void) {
    if (!this.ls.has(t)) this.ls.set(t, new Set());
    this.ls.get(t)!.add(fn);
  }
  removeEventListener(t: string, fn: () => void) {
    this.ls.get(t)?.delete(fn);
  }
  listenerCount = () => [...this.ls.values()].reduce((n, s) => n + s.size, 0);
  fire(t: string) {
    this.ls.get(t)?.forEach((f) => f());
  }
  loadMetadata(duration: number) {
    this.duration = duration;
    this.fire("durationchange");
    this.fire("loadedmetadata");
  }
  play() {
    if (this.refusePlay) return Promise.reject(new Error("NotAllowedError"));
    if (!this.paused) return Promise.resolve();
    if (this.ended) {
      this.currentTimeValue = 0;
      this.ended = false;
    }
    this.paused = false;
    this.fire("play");
    this.fire("playing");
    return Promise.resolve();
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.fire("pause");
  }
  advance(sec: number) {
    if (this.paused) return;
    this.currentTimeValue = Math.min(this.duration, this.currentTimeValue + sec);
    this.fire("timeupdate");
    if (this.currentTimeValue >= this.duration) this.finish();
  }
  /** The browser's order at the end: ended is already true when pause fires. */
  finish() {
    this.currentTimeValue = this.duration;
    this.ended = true;
    this.paused = true;
    this.fire("timeupdate");
    this.fire("pause");
    this.fire("ended");
  }
  fail(code = 4, message = "") {
    this.error = { code, message };
    this.paused = true;
    this.fire("error");
  }
}

export class FakeExpoPlayer implements ExpoPlayerLike {
  currentTime = 0;
  duration = 0;
  playing = false;
  status: ExpoPlayerLike["status"] = "loading";
  timeUpdateEventInterval = 0;
  removed = 0;
  private ls = new Map<string, Set<(p: never) => void>>();
  addListener(event: string, fn: (p: never) => void) {
    if (!this.ls.has(event)) this.ls.set(event, new Set());
    this.ls.get(event)!.add(fn);
    return {
      remove: () => {
        this.removed++;
        this.ls.get(event)?.delete(fn);
      },
    };
  }
  emit(event: string, payload?: unknown) {
    this.ls.get(event)?.forEach((f) => (f as (p: unknown) => void)(payload));
  }
  load(duration: number) {
    this.duration = duration;
    this.status = "readyToPlay";
    this.emit("sourceLoad", { duration });
    this.emit("statusChange", { status: "readyToPlay" });
  }
  play() {
    this.playing = true;
    this.emit("playingChange", { isPlaying: true });
  }
  pause() {
    if (!this.playing) return;
    this.playing = false;
    this.emit("playingChange", { isPlaying: false });
  }
  tick(sec: number) {
    this.currentTime = Math.min(this.duration, this.currentTime + sec);
    this.emit("timeUpdate", { currentTime: this.currentTime });
  }
}
