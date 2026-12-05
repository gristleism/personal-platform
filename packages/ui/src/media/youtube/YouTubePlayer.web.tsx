import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { embedUrl, IFRAME_API_URL } from "./embedUrl";
import { useLatest } from "./useLatest";
import { fakePlayerEnabled, youtubeConfig, LOAD_TIMEOUT_MS, POLL_MS, YT_STATE, type PlayerState, type YouTubePlayerHandle, type YouTubePlayerProps } from "./types";

/**
 * Web player: an iframe to YouTube's embed URL, driven through the IFrame
 * Player API (loaded once, on the first tap of any YouTube card). YouTube's
 * own controls and branding stay visible. It polls getCurrentTime every
 * POLL_MS while playing and pauses at `endSec` itself (the `end` parameter
 * alone resets on replay). Under Jest, and when the app's `fake()` says so,
 * it renders the fake player instead.
 */

type YTPlayer = {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(sec: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  destroy(): void;
};
type YTNamespace = {
  Player: new (
    el: HTMLIFrameElement,
    opts: { events: { onReady?: () => void; onStateChange?: (e: { data: number }) => void; onError?: (e: { data: number }) => void } },
  ) => YTPlayer;
};
type YTWindow = Window & { YT?: YTNamespace & { loaded?: number }; onYouTubeIframeAPIReady?: () => void };

let apiPromise: Promise<YTNamespace> | undefined;

/** Loads https://www.youtube.com/iframe_api once. Rejects (and allows a retry) when it cannot load. */
function loadIframeApi(): Promise<YTNamespace> {
  const w = window as YTWindow;
  if (w.YT?.Player && w.YT.loaded) return Promise.resolve(w.YT);
  return (apiPromise ??= new Promise<YTNamespace>((resolve, reject) => {
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(w.YT!);
    };
    const script = document.createElement("script");
    script.src = IFRAME_API_URL;
    script.async = true;
    script.onerror = () => {
      script.remove();
      apiPromise = undefined;
      reject(new Error("iframe_api failed to load"));
    };
    document.head.appendChild(script);
  }));
}

function IframePlayer({ videoId, startSec, endSec, resumeSec, onReady, onTick, onEnded, onError, testID, ref }: YouTubePlayerProps & { ref?: Ref<YouTubePlayerHandle> }) {
  const iframe = useRef<HTMLIFrameElement | null>(null);
  const player = useRef<YTPlayer | null>(null);
  const cb = useLatest({ onReady, onTick, onEnded, onError });
  const poll = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const endedSent = useRef(false);
  const lastState = useRef<PlayerState>("unstarted");
  // The iframe src is fixed at mount; later seeks go through the API.
  const [src] = useState(() => embedUrl(videoId, resumeSec ?? startSec, endSec, window.location.origin));

  const now = () => {
    try {
      return player.current?.getCurrentTime() ?? 0;
    } catch {
      return 0;
    }
  };
  const stopPoll = () => {
    if (poll.current !== undefined) clearInterval(poll.current);
    poll.current = undefined;
  };
  const reachEnd = () => {
    if (endedSent.current) return;
    endedSent.current = true;
    player.current?.pauseVideo();
    cb.current.onEnded?.();
  };

  useImperativeHandle(ref, () => ({
    play() {
      const p = player.current;
      if (!p) return;
      if (now() >= endSec - youtubeConfig().endToleranceSec) p.seekTo(startSec, true);
      endedSent.current = false;
      p.playVideo();
    },
    pause() {
      player.current?.pauseVideo();
    },
    seekTo(sec: number) {
      const p = player.current;
      if (!p) return;
      endedSent.current = false;
      p.seekTo(sec, true);
      cb.current.onTick({ positionSec: sec, state: lastState.current });
    },
  }));

  useEffect(() => {
    let alive = true;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      cb.current.onError?.("offline");
      return;
    }
    const timeout = setTimeout(() => alive && !player.current && cb.current.onError?.("offline"), LOAD_TIMEOUT_MS);
    loadIframeApi()
      .then((YT) => {
        if (!alive || !iframe.current) return;
        const p = new YT.Player(iframe.current, {
          events: {
            onReady: () => {
              if (!alive) return;
              player.current = p;
              clearTimeout(timeout);
              cb.current.onReady?.();
            },
            onStateChange: (e) => {
              if (!alive) return;
              const state = YT_STATE[e.data] ?? "unstarted";
              lastState.current = state;
              const positionSec = now();
              if (state === "playing") {
                stopPoll();
                poll.current = setInterval(() => {
                  const t = now();
                  cb.current.onTick({ positionSec: t, state: "playing" });
                  if (t >= endSec) reachEnd();
                  // Played again with YouTube's own controls after the end: stop at the end again.
                  else if (t < endSec - youtubeConfig().endToleranceSec) endedSent.current = false;
                }, POLL_MS);
              } else stopPoll();
              cb.current.onTick({ positionSec, state });
              if (state === "ended") reachEnd();
            },
            onError: (e) => alive && cb.current.onError?.(e.data),
          },
        });
      })
      .catch(() => alive && cb.current.onError?.("offline"));
    return () => {
      alive = false;
      clearTimeout(timeout);
      stopPoll();
      try {
        player.current?.destroy();
      } catch {
        /* already gone */
      }
      player.current = null;
    };
    // The player is created once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <iframe
      ref={iframe}
      data-testid={testID}
      src={src}
      title="YouTube video player"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
      style={{ width: "100%", height: "100%", border: 0, display: "block" }}
    />
  );
}

export function YouTubePlayer(props: YouTubePlayerProps & { ref?: Ref<YouTubePlayerHandle> }) {
  if (fakePlayerEnabled()) {
    // Loaded only when the fake is asked for, so the real build never evaluates it.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { FakeYouTubePlayer } = require("./FakeYouTubePlayer") as typeof import("./FakeYouTubePlayer");
    return <FakeYouTubePlayer {...props} />;
  }
  return <IframePlayer {...props} />;
}
