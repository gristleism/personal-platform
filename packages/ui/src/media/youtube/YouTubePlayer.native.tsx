import { useEffect, useImperativeHandle, useRef, useState, type ComponentType, type Ref } from "react";
import { Linking } from "react-native";
import type { WebView as WebViewType, WebViewMessageEvent } from "react-native-webview";
import type { IOSWebViewProps, ShouldStartLoadRequest } from "react-native-webview/lib/WebViewTypes";
import { useLatest } from "./useLatest";
import { useUnitTheme } from "../../theme";
import { playerHtml } from "./embedUrl";
import { fakePlayerEnabled, youtubeConfig, LOAD_TIMEOUT_MS, POLL_MS, YT_STATE, type YouTubePlayerHandle, type YouTubePlayerProps } from "./types";

/**
 * Native player: react-native-webview rendering a small page (embedUrl.ts
 * `playerHtml`) that hosts YouTube's IFrame Player API, so playback is
 * YouTube's own player with its controls and branding. Messages come back via
 * `window.ReactNativeWebView.postMessage`; play / pause / seek go in with
 * `injectJavaScript`.
 *
 * Referer: YouTube refuses embeds that send no valid HTTP Referer (player
 * error 153, common in WKWebView since mid-2025). The page is loaded with
 * `baseUrl: youtubeConfig().origin + "/"` (the app's bundle id as an https origin) and
 * the player vars `origin` / `widget_referrer` say the same, which is the
 * fix other WebView players adopted (react-native-youtube-bridge 2.1.3
 * aligned baseUrl and origin the same way).
 *
 * NOT VERIFIED without a real iPhone (the test build is web): that YouTube
 * accepts this origin (no 153), inline playback with `playsinline`, that
 * playVideo() right after the tap is allowed (mediaPlaybackRequiresUserAction
 * false), fullscreen from YouTube's button, the pause when the app goes to the
 * background, and that the YouTube logo opens Safari / the YouTube app.
 * If 153 persists, the fallback is "Watch on YouTube" (always on the card).
 */

type Msg =
  | { type: "ready" }
  | { type: "state"; state: number; positionSec: number }
  | { type: "time"; positionSec: number }
  | { type: "end"; positionSec: number }
  | { type: "error"; code: number | "offline" };

function NativePlayer({ videoId, startSec, endSec, resumeSec, onReady, onTick, onEnded, onError, testID, ref }: YouTubePlayerProps & { ref?: Ref<YouTubePlayerHandle> }) {
  // Required here, not at module level, so the web bundle and Jest never load the native module.
  // The package's combined iOS + Android + Windows prop type collapses to `never` with this
  // React Native's types, so it is typed with the iOS props (the app ships on iOS).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const WebView = (require("react-native-webview") as { WebView: unknown }).WebView as ComponentType<IOSWebViewProps & { allowsFullscreenVideo?: boolean; ref?: Ref<WebViewType> }>;
  const u = useUnitTheme();
  const web = useRef<WebViewType | null>(null);
  const ready = useRef(false);
  const lastState = useRef<ReturnType<typeof stateOf>>("unstarted");
  const cb = useLatest({ onReady, onTick, onEnded, onError });
  // Fixed at mount: the page starts at the resume point; later moves go through seekTo.
  const [html] = useState(() => playerHtml({ videoId, startSec: resumeSec ?? startSec, endSec, background: u.raise, pollMs: POLL_MS }));

  const run = (js: string) => web.current?.injectJavaScript(`try { ${js} } catch (e) {} true;`);
  useImperativeHandle(ref, () => ({
    play: () => run("window.__player.play();"),
    pause: () => run("window.__player.pause();"),
    seekTo: (sec: number) => run(`window.__player.seekTo(${Number(sec) || 0});`),
  }));

  useEffect(() => {
    const t = setTimeout(() => !ready.current && cb.current.onError?.("offline"), LOAD_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [cb]);

  const onMessage = (e: WebViewMessageEvent) => {
    let m: Msg;
    try {
      m = JSON.parse(e.nativeEvent.data) as Msg;
    } catch {
      return;
    }
    switch (m.type) {
      case "ready":
        ready.current = true;
        cb.current.onReady?.();
        break;
      case "state": {
        const state = stateOf(m.state);
        lastState.current = state;
        cb.current.onTick({ positionSec: m.positionSec, state });
        if (state === "ended") cb.current.onEnded?.();
        break;
      }
      case "time":
        cb.current.onTick({ positionSec: m.positionSec, state: lastState.current });
        break;
      case "end":
        cb.current.onEnded?.();
        break;
      case "error":
        cb.current.onError?.(m.code);
        break;
    }
  };

  // Stay on the player page; anything else the player links to (logo, title, "Watch on YouTube") opens outside the app.
  const onShouldStart = (req: ShouldStartLoadRequest) => {
    const url = req.url;
    if (url === "about:blank" || url.startsWith(youtubeConfig().origin) || url.startsWith("https://www.youtube.com/embed/") || req.isTopFrame === false) return true;
    void Linking.openURL(url).catch(() => {});
    return false;
  };

  return (
    <WebView
      ref={web}
      testID={testID}
      source={{ html, baseUrl: `${youtubeConfig().origin}/` }}
      originWhitelist={["*"]}
      javaScriptEnabled
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      // Typed Android-only by the package; on iOS YouTube's fullscreen button uses WKWebView's element fullscreen.
      allowsFullscreenVideo
      allowsAirPlayForMediaPlayback
      scrollEnabled={false}
      bounces={false}
      onMessage={onMessage}
      onShouldStartLoadWithRequest={onShouldStart}
      onError={() => cb.current.onError?.("offline")}
      style={{ flex: 1, backgroundColor: u.raise }}
    />
  );
}

const stateOf = (n: number) => YT_STATE[n] ?? "unstarted";

export function YouTubePlayer(props: YouTubePlayerProps & { ref?: Ref<YouTubePlayerHandle> }) {
  if (fakePlayerEnabled()) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { FakeYouTubePlayer } = require("./FakeYouTubePlayer") as typeof import("./FakeYouTubePlayer");
    return <FakeYouTubePlayer {...props} />;
  }
  return <NativePlayer {...props} />;
}
