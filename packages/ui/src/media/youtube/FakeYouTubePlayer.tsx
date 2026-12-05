import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { View } from "react-native";
import { Button } from "../../atoms/buttons";
import { Meta } from "../../atoms/text";
import { useStyles, type UnitTheme } from "../../theme";
import { webQueryParam } from "../../web";
import { formatClock } from "../time";
import { useLatest } from "./useLatest";
import { POLL_MS, youtubeConfig, type PlayerState, type YouTubePlayerHandle, type YouTubePlayerProps } from "./types";

/**
 * Deterministic stand-in for YouTube's player (Jest, and web with `?ytfake=1`):
 * a plain box with a clock that advances `speed` seconds per real second while
 * playing (default 1; `?ytspeed=` or `<testGlobal>.setSpeed`). It reports the
 * same callbacks as the real players, plus `atMs` in a virtual time line so
 * that `advance(sec)` counts as `sec` seconds of watching.
 *
 * `window[testGlobal]` (web) / `globalThis[testGlobal]` (Jest; `testGlobal` from `configureYouTube`,
 * default `__YT__`) drives the most
 * recently started (else mounted) fake:
 *   advance(sec)  play `sec` more seconds (only while playing)
 *   end()         the player's ended state at the part's end
 *   play() pause() seekTo(sec) setSpeed(x) fail(code) state()
 */

type Fake = {
  id: number;
  advance(sec: number): void;
  end(): void;
  play(): void;
  pause(): void;
  seekTo(sec: number): void;
  setSpeed(x: number): void;
  fail(code: number | "offline"): void;
  state(): { positionSec: number; state: PlayerState; videoId: string };
};

const fakes: Fake[] = [];
let active: Fake | undefined;
let seq = 0;
const current = () => active ?? fakes[fakes.length - 1];

function expose() {
  const g = globalThis as unknown as Record<string, unknown> & { window?: Record<string, unknown> };
  const name = youtubeConfig().testGlobal;
  const api = {
    advance: (sec: number) => current()?.advance(sec),
    end: () => current()?.end(),
    play: () => current()?.play(),
    pause: () => current()?.pause(),
    seekTo: (sec: number) => current()?.seekTo(sec),
    setSpeed: (x: number) => current()?.setSpeed(x),
    fail: (code: number | "offline") => current()?.fail(code),
    state: () => current()?.state() ?? null,
    count: () => fakes.length,
  };
  g[name] = api;
  if (g.window) g.window[name] = api;
}

const makeStyles = (u: UnitTheme) => ({
  box: { flex: 1, backgroundColor: u.raise, padding: u.space.md, justifyContent: "space-between" as const },
});

export function FakeYouTubePlayer({ videoId, startSec, endSec, resumeSec, onReady, onTick, onEnded, onError, testID, ref }: YouTubePlayerProps & { ref?: Ref<YouTubePlayerHandle> }) {
  const s = useStyles(makeStyles);
  const [view, setView] = useState<{ positionSec: number; state: PlayerState }>({ positionSec: resumeSec ?? startSec, state: "unstarted" });
  const st = useRef({ positionSec: resumeSec ?? startSec, state: "unstarted" as PlayerState, speed: Number(webQueryParam("ytspeed")) || 1, offsetMs: 0 });
  const cb = useLatest({ onReady, onTick, onEnded, onError });
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const self = useRef<Fake | null>(null);

  const report = () => {
    const { positionSec, state } = st.current;
    setView({ positionSec, state });
    cb.current.onTick({ positionSec, state, atMs: Date.now() + st.current.offsetMs });
  };
  const stopTimer = () => {
    if (timer.current !== undefined) clearInterval(timer.current);
    timer.current = undefined;
  };
  const setState = (state: PlayerState) => {
    st.current.state = state;
    if (state !== "playing") stopTimer();
    report();
  };
  /**
   * Plays `sec` seconds; pauses at the part's end like the real players.
   * `skipTime`: the seconds also pass on the virtual clock (advance), so they count as watched.
   */
  const run = (sec: number, skipTime = false) => {
    if (st.current.state !== "playing") return;
    const step = Math.min(sec, Math.max(0, endSec - st.current.positionSec));
    st.current.positionSec += step;
    if (skipTime) st.current.offsetMs += step * 1000;
    if (st.current.positionSec >= endSec) {
      report();
      setState("paused");
      cb.current.onEnded?.();
    } else report();
  };

  const api: YouTubePlayerHandle = {
    play() {
      if (st.current.state === "playing") return;
      if (st.current.positionSec >= endSec) st.current.positionSec = startSec;
      active = self.current ?? undefined;
      setState("playing");
      stopTimer();
      timer.current = setInterval(() => run((POLL_MS / 1000) * st.current.speed), POLL_MS);
    },
    pause() {
      if (st.current.state !== "playing") return;
      setState("paused");
    },
    seekTo(sec: number) {
      st.current.positionSec = Math.max(0, sec);
      report();
    },
  };
  useImperativeHandle(ref, () => api);

  useEffect(() => {
    const fake: Fake = {
      id: ++seq,
      advance: (sec) => run(sec, true),
      end: () => {
        st.current.positionSec = endSec;
        setState("ended");
        cb.current.onEnded?.();
      },
      play: () => api.play(),
      pause: () => api.pause(),
      seekTo: (sec) => api.seekTo(sec),
      setSpeed: (x) => {
        st.current.speed = x > 0 ? x : 1;
      },
      fail: (code) => cb.current.onError?.(code),
      state: () => ({ positionSec: st.current.positionSec, state: st.current.state, videoId }),
    };
    self.current = fake;
    fakes.push(fake);
    expose();
    const ready = setTimeout(() => cb.current.onReady?.(), 0);
    return () => {
      clearTimeout(ready);
      stopTimer();
      fakes.splice(fakes.indexOf(fake), 1);
      if (active === fake) active = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const playing = view.state === "playing";
  return (
    <View style={s.box} testID={testID ? `${testID}-fake` : undefined}>
      <Meta testID={testID ? `${testID}-fake-state` : undefined}>Test player, {view.state}</Meta>
      <Meta tone="fg" testID={testID ? `${testID}-fake-time` : undefined}>
        {formatClock(view.positionSec)}
      </Meta>
      <Button label={playing ? "Pause test player" : "Play test player"} testID={testID ? `${testID}-fake-toggle` : undefined} onPress={() => (playing ? api.pause() : api.play())} />
    </View>
  );
}
