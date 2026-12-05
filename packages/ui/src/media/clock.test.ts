import { bindExpoPlayer, bindMediaElement, elementState, playbackEventsBetween, playerClock, trackPlayback, type PlaybackEvent } from "./clock";
import { FakeExpoPlayer, FakeMediaElement } from "./fakeMedia";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("web: HTMLMediaElement adapter", () => {
  test("maps element state: duration falls back until metadata, playing, ended, error", () => {
    const el = new FakeMediaElement();
    expect(elementState(el, 260)).toMatchObject({ position: 0, duration: 260, playing: false, ended: false, error: undefined });
    el.duration = 250;
    el.paused = false;
    el.currentTimeValue = 12.5;
    expect(elementState(el, 260)).toMatchObject({ position: 12.5, duration: 250, playing: true });
    el.ended = true;
    expect(elementState(el, 260)).toMatchObject({ playing: false, ended: true });
    el.error = { code: 4, message: "" };
    expect(elementState(el, 260).error).toBe("media error 4");
  });

  test("play / pause / seek go to the element; its events drive the clock and the learner events", async () => {
    const el = new FakeMediaElement();
    const clock = playerClock(260);
    const evs: PlaybackEvent[] = [];
    trackPlayback(clock, (e) => evs.push(e));
    const unbind = bindMediaElement(el, clock);
    el.loadMetadata(250);
    expect(clock.get().duration).toBe(250);
    expect(evs).toEqual([]);

    clock.play();
    await flush();
    expect(clock.get().playing).toBe(true);
    el.advance(10);
    expect(clock.get().position).toBe(10);
    clock.pause();
    expect(clock.get()).toMatchObject({ playing: false, position: 10 });
    clock.seek(400); // clamped to the clip
    expect(el.currentTime).toBeCloseTo(249.99);
    clock.play();
    await flush();
    el.advance(5);
    expect(clock.get()).toMatchObject({ playing: false, ended: true, position: 250 });
    expect(evs).toEqual([
      { kind: "play", atSec: 0 },
      { kind: "pause", atSec: 10 },
      { kind: "play", atSec: 250 },
      { kind: "completed" },
    ]);
    // Play after the end starts again from the top.
    clock.play();
    await flush();
    expect(clock.get()).toMatchObject({ playing: true, ended: false, position: 0 });

    unbind();
    expect(el.listenerCount()).toBe(0);
    expect(el.paused).toBe(true);
  });

  test("a refused play() reports nothing; an error stops it and never completes", async () => {
    const el = new FakeMediaElement();
    el.refusePlay = true;
    const clock = playerClock(60);
    const evs: PlaybackEvent[] = [];
    trackPlayback(clock, (e) => evs.push(e));
    bindMediaElement(el, clock);
    clock.play();
    await flush();
    expect(clock.get().playing).toBe(false);
    el.fail(4);
    expect(clock.get().error).toBe("media error 4");
    clock.play();
    el.ended = true;
    el.fire("ended");
    expect(evs).toEqual([]);
  });
});

describe("native: expo-video adapter", () => {
  test("listeners map to the clock; the end counts once even when playingChange comes first", () => {
    const p = new FakeExpoPlayer();
    const clock = playerClock(30);
    const evs: PlaybackEvent[] = [];
    trackPlayback(clock, (e) => evs.push(e));
    const unbind = bindExpoPlayer(p, clock);
    expect(p.timeUpdateEventInterval).toBe(0.25);
    expect(clock.get().duration).toBe(30); // fallback until the source loads
    p.load(20);
    expect(clock.get().duration).toBe(20);
    clock.play();
    p.tick(5);
    expect(clock.get()).toMatchObject({ playing: true, position: 5 });
    clock.seek(8);
    expect(p.currentTime).toBe(8);
    clock.pause();
    clock.play();
    p.currentTime = 20;
    p.playing = false;
    p.emit("playingChange", { isPlaying: false });
    p.emit("playToEnd");
    expect(evs).toEqual([
      { kind: "play", atSec: 0 },
      { kind: "pause", atSec: 8 },
      { kind: "play", atSec: 8 },
      { kind: "completed" },
    ]);
    // Replay from the end seeks to 0 first.
    clock.play();
    expect(p.currentTime).toBe(0);
    unbind();
    expect(p.removed).toBe(5);
  });

  test("status error shows as an error, no completion", () => {
    const p = new FakeExpoPlayer();
    const clock = playerClock(30);
    const evs: PlaybackEvent[] = [];
    trackPlayback(clock, (e) => evs.push(e));
    bindExpoPlayer(p, clock);
    p.emit("statusChange", { status: "error", error: { message: "404" } });
    expect(clock.get().error).toBe("404");
    p.emit("playToEnd");
    expect(evs).toEqual([]);
  });
});

test("playbackEventsBetween", () => {
  const base = { position: 3.4, duration: 10, playing: false, ended: false };
  expect(playbackEventsBetween(base, { ...base, playing: true })).toEqual([{ kind: "play", atSec: 3 }]);
  expect(playbackEventsBetween({ ...base, playing: true }, base)).toEqual([{ kind: "pause", atSec: 3 }]);
  expect(playbackEventsBetween({ ...base, playing: true }, { ...base, ended: true })).toEqual([{ kind: "completed" }]);
  expect(playbackEventsBetween(base, { ...base, position: 5 })).toEqual([]);
});
