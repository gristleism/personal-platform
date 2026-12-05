/**
 * A media clock: one interface for whatever plays (an HTML <video> or <audio>, expo-video, a timer), so a
 * player's controls and its progress read one state. `playerClock` is the real players' clock: its state is
 * what the player reports, connected by `bindMediaElement` (web) or `bindExpoPlayer` (expo-video). Pure, and
 * driven by the fakes in `./fakeMedia` in tests.
 */

export type ClockState = {
  position: number;
  duration: number;
  playing: boolean;
  ended: boolean;
  /** A real player that could not load or play (a timer clock never sets it). */
  error?: string;
};
export type Clock = {
  get(): ClockState;
  play(): void;
  pause(): void;
  /** Moves the playhead (clamped to the clip); keeps playing if it was. */
  seek(sec: number): void;
  /** Called on every change (tick, play, pause, seek, end). Returns an unsubscribe. */
  subscribe(fn: (s: ClockState) => void): () => void;
  /** Stops timers for good (unmount). */
  dispose(): void;
};


export type PlayerControls = { play(): void; pause(): void; seek(sec: number): void };

export type PlayerClock = Clock & {
  /** The surface reports what the player says (position, duration, playing, ended, error). */
  report(patch: Partial<ClockState>): void;
  /** The surface connects its controls once the player exists; null when it goes away. */
  connect(controls: PlayerControls | null): void;
};

const finite = (n: number | undefined | null): n is number => typeof n === "number" && Number.isFinite(n);

/** A real player's clock: starts at `durationSec` (if known) and takes the player's reports from then on. */
export function playerClock(durationSec?: number): PlayerClock {
  let st: ClockState = { position: 0, duration: Math.max(0, durationSec ?? 0), playing: false, ended: false };
  let controls: PlayerControls | null = null;
  const subs = new Set<(s: ClockState) => void>();
  const set = (next: Partial<ClockState>) => {
    const merged = { ...st, ...next };
    if (
      merged.position === st.position &&
      merged.duration === st.duration &&
      merged.playing === st.playing &&
      merged.ended === st.ended &&
      merged.error === st.error
    )
      return;
    st = merged;
    subs.forEach((f) => f(st));
  };
  const clamp = (sec: number) => {
    const max = st.duration > 0 ? st.duration - 0.01 : Number.POSITIVE_INFINITY;
    return Math.max(0, Math.min(max, finite(sec) ? sec : 0));
  };
  return {
    get: () => st,
    play() {
      if (st.playing || st.error || !controls) return;
      // A finished clip starts again from the top (the browser does this itself; AVPlayer does not).
      if (st.ended) {
        controls.seek(0);
        set({ position: 0, ended: false });
      }
      controls.play();
    },
    pause() {
      if (!st.playing) return;
      controls?.pause();
      // Without a player (unmounting) there is nothing left to report the pause.
      if (!controls) set({ playing: false });
    },
    seek(sec) {
      if (st.error) return;
      const to = clamp(sec);
      controls?.seek(to);
      set({ position: to, ended: false });
    },
    report: set,
    connect(c) {
      controls = c;
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    dispose() {
      controls = null;
      subs.clear();
    },
  };
}

/** What happened between two reported states: started, paused (not at the end) or finished. */
export type PlaybackEvent = { kind: "play"; atSec: number } | { kind: "pause"; atSec: number } | { kind: "completed" };

export function playbackEventsBetween(prev: ClockState, next: ClockState): PlaybackEvent[] {
  const atSec = Math.round(next.position);
  if (next.ended && !prev.ended && !next.error) return [{ kind: "completed" }];
  if (next.playing && !prev.playing) return [{ kind: "play", atSec }];
  if (!next.playing && prev.playing && !next.ended) return [{ kind: "pause", atSec }];
  return [];
}

/** Calls `onEvent` with play / pause / completed as the clock reports them. Returns an unsubscribe. */
export function trackPlayback(clock: Clock, onEvent: (e: PlaybackEvent) => void): () => void {
  let prev = clock.get();
  return clock.subscribe((next) => {
    const evs = playbackEventsBetween(prev, next);
    prev = next;
    evs.forEach(onEvent);
  });
}

// ---- Web: an HTMLMediaElement --------------------------------------------

/** The part of HTMLMediaElement the clock uses (a fake in tests). */
export type MediaElementLike = {
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly ended: boolean;
  readonly error: { message?: string; code?: number } | null;
  play(): Promise<void> | void;
  pause(): void;
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
};

export const MEDIA_ELEMENT_EVENTS = ["timeupdate", "durationchange", "loadedmetadata", "play", "playing", "pause", "ended", "seeked", "error"] as const;

/** The clock state an element shows right now. */
export function elementState(el: MediaElementLike, fallbackDuration: number): Partial<ClockState> {
  const duration = finite(el.duration) && el.duration > 0 ? el.duration : fallbackDuration;
  return {
    position: finite(el.currentTime) ? el.currentTime : 0,
    duration,
    playing: !el.paused && !el.ended && !el.error,
    ended: el.ended,
    error: el.error ? el.error.message || `media error ${el.error.code ?? ""}`.trim() : undefined,
  };
}

/** Connects an element to the clock: controls in, events out. Returns the cleanup (pauses the element). */
export function bindMediaElement(el: MediaElementLike, clock: PlayerClock): () => void {
  const fallback = clock.get().duration;
  const sync = () => clock.report(elementState(el, fallback));
  MEDIA_ELEMENT_EVENTS.forEach((t) => el.addEventListener(t, sync));
  clock.connect({
    play: () => {
      try {
        const p = el.play();
        // Refused (autoplay policy, no source): nothing started, so nothing is reported as started.
        if (p && typeof p.then === "function") p.then(sync, sync);
      } catch {
        sync();
      }
    },
    pause: () => el.pause(),
    seek: (sec) => {
      el.currentTime = sec;
    },
  });
  sync();
  return () => {
    MEDIA_ELEMENT_EVENTS.forEach((t) => el.removeEventListener(t, sync));
    clock.connect(null);
    try {
      el.pause();
    } catch {
      /* already gone */
    }
  };
}

// ---- Native: an expo-video VideoPlayer ------------------------------------

/** The part of expo-video's VideoPlayer the clock uses (a fake in tests). */
export type ExpoPlayerLike = {
  currentTime: number;
  readonly duration: number;
  readonly playing: boolean;
  readonly status: "idle" | "loading" | "readyToPlay" | "error";
  timeUpdateEventInterval: number;
  play(): void;
  pause(): void;
  addListener(event: string, fn: (payload: never) => void): { remove(): void };
};

/** Seconds from the end within which a stop counts as the end (playingChange can arrive before playToEnd). */
export const END_TOLERANCE_SEC = 0.25;

export function bindExpoPlayer(player: ExpoPlayerLike, clock: PlayerClock): () => void {
  const fallback = clock.get().duration;
  const dur = () => (finite(player.duration) && player.duration > 0 ? player.duration : fallback);
  player.timeUpdateEventInterval = 0.25;
  const subs = [
    player.addListener("timeUpdate", ((p: { currentTime: number }) => {
      if (finite(p.currentTime)) clock.report({ position: p.currentTime });
    }) as (payload: never) => void),
    player.addListener("sourceLoad", ((p: { duration: number }) => {
      if (finite(p.duration) && p.duration > 0) clock.report({ duration: p.duration });
    }) as (payload: never) => void),
    player.addListener("statusChange", ((p: { status: string; error?: { message: string } }) => {
      if (p.status === "error") clock.report({ playing: false, error: p.error?.message || "playback error" });
      else if (p.status === "readyToPlay") clock.report({ duration: dur(), error: undefined });
    }) as (payload: never) => void),
    player.addListener("playingChange", ((p: { isPlaying: boolean }) => {
      if (p.isPlaying) clock.report({ playing: true, ended: false, position: player.currentTime });
      else {
        const d = dur();
        const atEnd = d > 0 && player.currentTime >= d - END_TOLERANCE_SEC;
        clock.report({ playing: false, position: atEnd ? d : player.currentTime, ended: atEnd || clock.get().ended });
      }
    }) as (payload: never) => void),
    player.addListener("playToEnd", (() => {
      clock.report({ playing: false, ended: true, position: dur() });
    }) as (payload: never) => void),
  ];
  clock.connect({
    play: () => player.play(),
    pause: () => player.pause(),
    seek: (sec) => {
      player.currentTime = sec;
    },
  });
  clock.report({ duration: dur(), position: finite(player.currentTime) ? player.currentTime : 0, playing: player.playing });
  return () => {
    subs.forEach((s) => s.remove());
    clock.connect(null);
    try {
      player.pause();
    } catch {
      /* released with the view */
    }
  };
}
