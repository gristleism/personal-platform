import { act } from "react";
import { render, snapshotLooks } from "../../testing/render";
import { _playbackHolder, claimPlayback, configureYouTube, embedUrl, IFRAME_API_URL, playerHtml, releasePlayback, YouTubePlayer } from "./index";

const ORIGIN = "https://net.example.app";
configureYouTube({ origin: ORIGIN, testGlobal: "__TEST_YT__" });

type Driver = { advance(sec: number): void; end(): void; state(): { positionSec: number; state: string } | null };
const driver = () => (globalThis as unknown as { __TEST_YT__: Driver }).__TEST_YT__;

test("web embed URL: JS API, inline, no related videos from other channels, the part's bounds, our origin", () => {
  const u = new URL(embedUrl("abcdefghijk", 245.7, 489.2, "http://localhost:4173"));
  expect(u.origin + u.pathname).toBe("https://www.youtube.com/embed/abcdefghijk");
  expect(Object.fromEntries(u.searchParams)).toEqual({ enablejsapi: "1", playsinline: "1", rel: "0", autoplay: "1", start: "245", end: "490", origin: "http://localhost:4173" });
  expect(u.searchParams.has("controls")).toBe(false);
});

test("native player page: the configured origin everywhere, playsinline, and the IFrame API", () => {
  const html = playerHtml({ videoId: "abcdefghijk", startSec: 0, endSec: 245, background: "#000", pollMs: 500 });
  expect(html).toContain(`"origin":"${ORIGIN}"`);
  expect(html).toContain("widget_referrer: cfg.origin");
  expect(html).toContain("playsinline: 1");
  expect(html).toContain(`src="${IFRAME_API_URL}"`);
  expect(html).toContain("window.ReactNativeWebView.postMessage");
  expect(html).not.toMatch(/controls:\s*0/);
});

test("the fake player under Jest", () => snapshotLooks(() => <YouTubePlayer videoId="abcdefghijk" startSec={10} endSec={70} onTick={() => {}} testID="yt" />));

test("the fake player reports ticks, counts advanced time, pauses at the part's end", () => {
  jest.useFakeTimers();
  const ticks: { positionSec: number; state: string }[] = [];
  const onEnded = jest.fn();
  const onReady = jest.fn();
  const r = render(<YouTubePlayer videoId="abcdefghijk" startSec={10} endSec={70} onTick={(t) => ticks.push(t)} onEnded={onEnded} onReady={onReady} testID="yt" />);
  act(() => jest.advanceTimersByTime(1));
  expect(onReady).toHaveBeenCalled();
  act(() => r.byTestId("yt-fake-toggle").props.onClick({}));
  expect(driver().state()).toMatchObject({ state: "playing", positionSec: 10 });
  act(() => driver().advance(30));
  expect(driver().state()?.positionSec).toBe(40);
  act(() => driver().advance(100));
  expect(onEnded).toHaveBeenCalledTimes(1);
  expect(driver().state()).toMatchObject({ state: "paused", positionSec: 70 });
  expect(ticks.at(-1)).toMatchObject({ state: "paused" });
  r.unmount();
  jest.useRealTimers();
});

test("one player plays at a time", () => {
  const a = jest.fn();
  claimPlayback("a", a);
  claimPlayback("b", () => {});
  expect(a).toHaveBeenCalled();
  expect(_playbackHolder()).toBe("b");
  releasePlayback("b");
  expect(_playbackHolder()).toBeNull();
});
