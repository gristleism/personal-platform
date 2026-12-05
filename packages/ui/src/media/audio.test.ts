import { createFakeEngine, idleStatus, type EngineStatus } from "./audio";

const meta = { title: "Episode", artist: "Show" };

test("the fake engine loads paused at the start position, plays at its rate and ends once", () => {
  jest.useFakeTimers();
  const e = createFakeEngine(10);
  const seen: EngineStatus[] = [];
  e.subscribe((s) => seen.push(s));
  e.load("https://example.test/a.mp3", { positionSec: 4, rate: 2, metadata: meta });
  expect(e.status).toEqual({ ...idleStatus, positionSec: 4, durationSec: 10 });
  e.play();
  jest.advanceTimersByTime(2000);
  expect(e.status.positionSec).toBe(8);
  jest.advanceTimersByTime(5000);
  expect(e.status).toMatchObject({ positionSec: 10, playing: false, ended: true });
  expect(seen.filter((s) => s.ended).length).toBe(seen.length - seen.findIndex((s) => s.ended));
  e.play();
  expect(e.status.positionSec).toBe(0);
  e.externalPause();
  e.fail("gone");
  expect(e.status).toMatchObject({ playing: false, error: "gone" });
  e.unload();
  expect(e.uri).toBeNull();
  expect(e.calls).toEqual(["load https://example.test/a.mp3 @4", "play", "play", "unload"]);
  jest.useRealTimers();
});
