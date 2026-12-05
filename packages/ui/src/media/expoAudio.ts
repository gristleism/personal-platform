import { createAudioPlayer, setAudioModeAsync, type AudioPlayer, type AudioStatus } from "expo-audio";
import { idleStatus, type AudioEngine, type EngineStatus, type LoadOptions } from "./audio";

/**
 * AudioEngine over expo-audio (one AudioPlayer for the app, reused with
 * `replace`). Needs `expo-audio` in the app (an optional peer of @platform/ui). Native and web share this code; expo-audio's web player wraps
 * an <audio> element and the Media Session API.
 *
 * - Audio mode (once): plays in silent mode, keeps playing in the background
 *   (needs UIBackgroundModes audio, set by the expo-audio config plugin in
 *   app.json), and pauses other apps' audio (`doNotMix`).
 * - Lock screen / Control Center: `setActiveForLockScreen` with the title,
 *   artist and artwork, and skip buttons (`skip`, default back 15 s and
 *   forward 30 s). Remote
 *   commands act on the player directly; the store sees them as status
 *   changes (an outside pause is reported like a pause).
 * - A seek right after `replace` can be dropped while the item loads, so the
 *   start position is applied again on the first loaded status.
 */
export function createExpoAudioEngine({ skip = { back: 15, forward: 30 } }: { skip?: { back: number; forward: number } } = {}): AudioEngine {
  let player: AudioPlayer | null = null;
  let modeSet = false;
  let loaded = false;
  let pendingSeek: number | null = null;
  let ended = false;
  let status: EngineStatus = { ...idleStatus };
  const listeners = new Set<(s: EngineStatus) => void>();

  const publish = (patch: Partial<EngineStatus>) => {
    status = { ...status, ...patch };
    listeners.forEach((l) => l(status));
  };

  function onStatus(s: AudioStatus) {
    if (s.isLoaded && !loaded) {
      loaded = true;
      if (pendingSeek !== null && Math.abs(s.currentTime - pendingSeek) > 1) void player?.seekTo(pendingSeek);
    }
    if (s.isLoaded && pendingSeek !== null && Math.abs(s.currentTime - pendingSeek) <= 1) pendingSeek = null;
    if (s.didJustFinish) ended = true;
    const durationSec = Number.isFinite(s.duration) && s.duration > 0 ? s.duration : status.durationSec;
    publish({
      // The web player's status derives `playing` from readyState and flickers while data loads; its own flag does not.
      playing: player ? player.playing : s.playing,
      // While a start seek is pending the player still reports 0.
      positionSec: pendingSeek !== null && s.currentTime < 1 ? pendingSeek : s.currentTime,
      durationSec,
      buffering: s.isBuffering,
      ended,
      error: s.error ?? null,
    });
  }

  function ensurePlayer(): AudioPlayer {
    if (!player) {
      player = createAudioPlayer(null, { updateInterval: 500 });
      player.addListener("playbackStatusUpdate", onStatus);
    }
    if (!modeSet) {
      modeSet = true;
      void setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: "doNotMix" }).catch(() => {
        modeSet = false;
      });
    }
    return player;
  }

  return {
    load(uri: string, o: LoadOptions) {
      const p = ensurePlayer();
      loaded = false;
      ended = false;
      pendingSeek = o.positionSec > 0 ? o.positionSec : null;
      p.replace({ uri, name: o.metadata.title });
      p.setPlaybackRate(o.rate, "high");
      if (o.positionSec > 0) void p.seekTo(o.positionSec).catch(() => {});
      try {
        p.setActiveForLockScreen(
          true,
          { title: o.metadata.title, artist: o.metadata.artist, albumTitle: o.metadata.album, artworkUrl: o.metadata.artworkUrl },
          { showSeekBackward: true, showSeekForward: true, seekBackwardIntervalSeconds: skip.back, seekForwardIntervalSeconds: skip.forward },
        );
      } catch {
        /* lock screen controls are best effort */
      }
      publish({ ...idleStatus, positionSec: o.positionSec, durationSec: 0 });
    },
    play() {
      if (!player) return;
      if (ended) {
        ended = false;
        void player.seekTo(0).catch(() => {});
      }
      player.play();
    },
    pause() {
      player?.pause();
    },
    seekTo(sec: number) {
      if (!player) return;
      ended = false;
      if (!loaded) pendingSeek = sec;
      void player.seekTo(sec).catch(() => {});
      publish({ positionSec: sec, ended: false });
    },
    setRate(rate: number) {
      player?.setPlaybackRate(rate, "high");
    },
    unload() {
      if (!player) return;
      player.pause();
      try {
        player.clearLockScreenControls();
      } catch {
        /* ignore */
      }
      player.replace(null);
      loaded = false;
      pendingSeek = null;
      ended = false;
      publish({ ...idleStatus });
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}
