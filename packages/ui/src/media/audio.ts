/**
 * An audio engine: one file loaded at a time, played, paused, seeked, sped up, with its status pushed to
 * subscribers. The app's player store drives it. The real one is `createExpoAudioEngine`
 * (`@platform/ui/media/expo-audio`, expo-audio: iOS, Android and web); `createFakeEngine` is a
 * deterministic stand-in for tests that advances on timers (jest fake timers drive it).
 */

export type EngineStatus = {
  playing: boolean;
  positionSec: number;
  /** 0 until the player knows. */
  durationSec: number;
  buffering: boolean;
  /** Playback reached the end of the file. */
  ended: boolean;
  error: string | null;
};

export type NowPlaying = { title: string; artist: string; album?: string; artworkUrl?: string };

export type LoadOptions = { positionSec: number; rate: number; metadata: NowPlaying };

export interface AudioEngine {
  /** Replaces whatever is loaded; paused at `positionSec`. */
  load(uri: string, opts: LoadOptions): void;
  play(): void;
  pause(): void;
  seekTo(sec: number): void;
  setRate(rate: number): void;
  unload(): void;
  /** Called on every status change (and periodically while playing). */
  subscribe(fn: (s: EngineStatus) => void): () => void;
}

export const idleStatus: EngineStatus = { playing: false, positionSec: 0, durationSec: 0, buffering: false, ended: false, error: null };

export type FakeEngine = AudioEngine & {
  status: EngineStatus;
  uri: string | null;
  rate: number;
  metadata: NowPlaying | null;
  calls: string[];
  /** Simulates an outside pause (lock screen, headphones unplugged, a phone call). */
  externalPause(): void;
  fail(message: string): void;
};

/** Advances `rate` seconds per second of (fake) time while playing; ends at `durationSec`. */
export function createFakeEngine(durationSec: number, opts: { tickMs?: number } = {}): FakeEngine {
  const tick = opts.tickMs ?? 1000;
  const listeners = new Set<(s: EngineStatus) => void>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const e: FakeEngine = {
    status: { ...idleStatus },
    uri: null,
    rate: 1,
    metadata: null,
    calls: [],
    load(uri, o) {
      e.calls.push(`load ${uri} @${o.positionSec}`);
      stop();
      e.uri = uri;
      e.rate = o.rate;
      e.metadata = o.metadata;
      set({ ...idleStatus, positionSec: o.positionSec, durationSec });
    },
    play() {
      e.calls.push("play");
      if (!e.uri) return;
      const from = e.status.ended ? 0 : e.status.positionSec;
      set({ playing: true, ended: false, positionSec: from });
      stop();
      timer = setInterval(() => {
        const next = Math.min(durationSec, e.status.positionSec + (e.rate * tick) / 1000);
        if (next >= durationSec) {
          stop();
          set({ positionSec: durationSec, playing: false, ended: true });
        } else set({ positionSec: next });
      }, tick);
    },
    pause() {
      e.calls.push("pause");
      stop();
      set({ playing: false });
    },
    seekTo(sec) {
      e.calls.push(`seek ${sec}`);
      set({ positionSec: Math.max(0, Math.min(durationSec, sec)), ended: false });
    },
    setRate(rate) {
      e.calls.push(`rate ${rate}`);
      e.rate = rate;
    },
    unload() {
      e.calls.push("unload");
      stop();
      e.uri = null;
      e.status = { ...idleStatus };
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    externalPause() {
      stop();
      set({ playing: false });
    },
    fail(message) {
      stop();
      set({ playing: false, error: message });
    },
  };
  function stop() {
    if (timer) clearInterval(timer);
    timer = undefined;
  }
  function set(patch: Partial<EngineStatus>) {
    e.status = { ...e.status, ...patch };
    listeners.forEach((l) => l(e.status));
  }
  return e;
}
