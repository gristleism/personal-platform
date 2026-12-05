import { youtubeConfig } from "./types";

/**
 * URLs and the player page shared by the two real players. YouTube's terms
 * require its own player with its controls and branding intact, so `controls`
 * is left at its default (shown) and nothing is drawn over the player.
 */

export const IFRAME_API_URL = "https://www.youtube.com/iframe_api";

const startParam = (sec: number) => Math.max(0, Math.floor(sec));
const endParam = (sec: number) => Math.max(1, Math.ceil(sec));

/** Web: the iframe's src (`origin` must be the embedding page's origin for the JS API to talk to it). */
export function embedUrl(videoId: string, startSec: number, endSec: number, origin: string): string {
  const q = new URLSearchParams({
    enablejsapi: "1",
    playsinline: "1",
    rel: "0",
    autoplay: "1",
    start: String(startParam(startSec)),
    end: String(endParam(endSec)),
    origin,
  });
  return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${q.toString()}`;
}

/**
 * Native: a small page for react-native-webview that hosts the IFrame Player
 * API and talks to React Native with `window.ReactNativeWebView.postMessage`
 * (messages `{type: "ready" | "state" | "time" | "end" | "error", ...}`); React Native
 * drives it through `window.__player.play() / pause() / seekTo(sec)` with
 * `injectJavaScript`. Load it with `source={{ html, baseUrl: origin + "/" }}` (`origin` from `configureYouTube`)
 * so the page (and so the Referer YouTube sees) has a real https origin; the
 * `origin` and `widget_referrer` player vars say the same.
 */
export function playerHtml(opts: { videoId: string; startSec: number; endSec: number; background: string; pollMs: number; origin?: string }): string {
  const cfg = JSON.stringify({
    videoId: opts.videoId,
    start: startParam(opts.startSec),
    end: endParam(opts.endSec),
    endSec: opts.endSec,
    origin: opts.origin ?? youtubeConfig().origin,
    pollMs: opts.pollMs,
  });
  // Keep the page free of `</script>` from data: cfg is JSON of numbers and an 11-character id.
  return `<!doctype html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<style>html,body{margin:0;padding:0;height:100%;overflow:hidden;background:${opts.background}}#p{position:absolute;top:0;left:0;width:100%;height:100%}</style>
</head><body>
<div id="p"></div>
<script>
var cfg = ${cfg};
var player = null, poll = null, endedSent = false;
function send(m) { try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch (e) {} }
function now() { try { return player.getCurrentTime(); } catch (e) { return 0; } }
function stopPoll() { if (poll) { clearInterval(poll); poll = null; } }
function startPoll() {
  stopPoll();
  poll = setInterval(function () {
    var t = now();
    send({ type: "time", positionSec: t });
    if (t >= cfg.endSec && !endedSent) { endedSent = true; player.pauseVideo(); send({ type: "end", positionSec: t }); }
  }, cfg.pollMs);
}
window.__player = {
  play: function () { if (!player) return; if (now() >= cfg.endSec - 0.5) { player.seekTo(cfg.start, true); } endedSent = false; player.playVideo(); },
  pause: function () { if (player) player.pauseVideo(); },
  seekTo: function (s) { if (!player) return; endedSent = false; player.seekTo(s, true); send({ type: "time", positionSec: s }); }
};
window.onYouTubeIframeAPIReady = function () {
  player = new YT.Player("p", {
    width: "100%", height: "100%", videoId: cfg.videoId, host: "https://www.youtube.com",
    playerVars: { playsinline: 1, rel: 0, enablejsapi: 1, start: cfg.start, end: cfg.end, origin: cfg.origin, widget_referrer: cfg.origin },
    events: {
      onReady: function () { send({ type: "ready" }); },
      onStateChange: function (e) {
        if (e.data === 1) startPoll(); else stopPoll();
        send({ type: "state", state: e.data, positionSec: now() });
      },
      onError: function (e) { send({ type: "error", code: e.data }); }
    }
  });
};
</script>
<script src="${IFRAME_API_URL}" onerror="send({type:'error',code:'offline'})"></script>
</body></html>`;
}
