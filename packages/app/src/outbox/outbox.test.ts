import { createOutbox, type OutboxOptions } from "./index";
import { _resetTelemetry, getEvents as getMarks } from "../telemetry";
import * as http from "../http/client";

type Rec = { id: string; name: string };

const memoryStorage = (initial: string | null = null) => {
  const st = {
    value: initial,
    load: async () => st.value,
    save: async (v: string) => {
      st.value = v;
    },
  };
  return st;
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const ok = (n: number, rejected: unknown[] = []) =>
  ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ accepted: n, rejected }) }) as unknown as Response;
const status = (code: number, retryAfter?: string) =>
  ({ ok: false, status: code, headers: { get: (h: string) => (h.toLowerCase() === "retry-after" ? (retryAfter ?? null) : null) } }) as unknown as Response;
const drops = () => getMarks().filter((e) => e.name === "demo_dropped").map((e) => [e.value, e.tags?.reason]);

function fakeTimers() {
  const t = { pending: [] as { fn: () => void; ms: number; id: number }[], delays: [] as number[], n: 0 };
  return Object.assign(t, {
    setTimer: (fn: () => void, ms: number) => {
      t.delays.push(ms);
      const id = ++t.n;
      t.pending.push({ fn, ms, id });
      return id;
    },
    clearTimer: (id: unknown) => {
      t.pending = t.pending.filter((p) => p.id !== id);
    },
    async fire() {
      const p = t.pending.shift()!;
      p.fn();
      await tick();
      await tick();
    },
  });
}

let seq = 0;
const rec = (name = "x"): Rec => ({ id: `r${++seq}`, name });
const make = (extra: Partial<OutboxOptions<Rec>> = {}) => {
  const timers = fakeTimers();
  const box = createOutbox<Rec>({
    name: "demo",
    path: "/v1/events",
    baseUrl: "https://api.test",
    useFixtures: false,
    getToken: async () => "t",
    storage: memoryStorage(),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    rejectedCount: (json: any) => (Array.isArray(json?.rejected) ? json.rejected.length : 0),
    ...extra,
  });
  return { box, timers };
};
const sentCount = (init: any) => JSON.parse(init.body).events.length;

let unauthorized: jest.SpyInstance;
beforeEach(() => {
  _resetTelemetry();
  unauthorized = jest.spyOn(http, "notifyUnauthorized").mockImplementation(() => {});
});
afterEach(() => unauthorized.mockRestore());

test("the queue is persisted and restored after a restart, revived records only", async () => {
  const storage = memoryStorage();
  const a = make({ storage, autoFlush: false }).box;
  a.enqueue(rec("t1"));
  await tick();
  expect(JSON.parse(storage.value!)).toHaveLength(1);
  storage.value = JSON.stringify([...JSON.parse(storage.value!), { nope: true }]);

  const b = make({ storage, autoFlush: false, revive: (r: any) => (typeof r?.name === "string" ? r : null) }).box; // restart
  b.enqueue(rec("t2"));
  await tick();
  await tick();
  expect(b.pending().map((e) => e.name)).toEqual(["t1", "t2"]);
});

test("flush posts the queue and clears what the server answered for; offline keeps it", async () => {
  const storage = memoryStorage();
  let online = false;
  const fetchImpl = jest.fn(async (_url: string, init: any) => {
    if (!online) throw new TypeError("Network request failed");
    return ok(sentCount(init));
  });
  const { box } = make({ storage, fetchImpl: fetchImpl as any, autoFlush: false });
  box.enqueue(rec("a"));
  box.enqueue(rec("b"));
  expect(await box.flush()).toBe(0);
  expect(box.pending()).toHaveLength(2);
  online = true;
  expect(await box.flush()).toBe(2);
  const [url, init] = fetchImpl.mock.calls[1] as any;
  expect(url).toBe("https://api.test/v1/events");
  expect(init.headers.authorization).toBe("Bearer t");
  expect(JSON.parse(init.body).events.map((e: Rec) => e.name)).toEqual(["a", "b"]);
  expect(box.pending()).toHaveLength(0);
  await tick();
  expect(JSON.parse(storage.value!)).toEqual([]);
});

test("a custom body", async () => {
  const fetchImpl = jest.fn(async () => ok(1));
  const { box } = make({ fetchImpl: fetchImpl as any, autoFlush: false, toBody: (batch) => ({ checkOffs: batch.map((r) => r.name) }) });
  box.enqueue(rec("a"));
  await box.flush();
  expect(JSON.parse((fetchImpl.mock.calls[0] as any)[1].body)).toEqual({ checkOffs: ["a"] });
});

test("server errors keep records; no token is a no-op", async () => {
  const { box } = make({ getToken: async () => null, autoFlush: false });
  box.enqueue(rec());
  expect(await box.flush()).toBe(0);
  box.configure({ getToken: async () => "t", fetchImpl: (async () => status(503)) as any });
  expect(await box.flush()).toBe(0);
  expect(box.pending()).toHaveLength(1);
});

test("start flushes a restored queue, is idempotent, and flushes on foreground", async () => {
  const storage = memoryStorage();
  make({ storage, autoFlush: false }).box.enqueue(rec());
  await tick();
  let fg: () => void = () => {};
  const unsub = jest.fn();
  const onForeground = jest.fn((cb: () => void) => ((fg = cb), unsub));
  let calls = 0;
  const fetchImpl = jest.fn(async (_u: string, init: any): Promise<Response> => (++calls === 2 ? status(503) : ok(sentCount(init))));
  const { box, timers } = make({ storage, fetchImpl: fetchImpl as any, onForeground });
  expect(await box.start()).toBe(1);
  await box.start();
  expect(onForeground).toHaveBeenCalledTimes(1);
  box.enqueue(rec());
  await timers.fire(); // 503: backoff armed
  expect(timers.pending).toHaveLength(1);
  fg();
  await tick();
  await tick();
  expect(box.pending()).toHaveLength(0);
  expect(timers.pending).toHaveLength(0);
  box.stop();
  expect(unsub).toHaveBeenCalled();
});

test("backoff doubles from the interval, capped; success resets it", async () => {
  let up = false;
  const fetchImpl = jest.fn(async (_u: string, init: any) => (up ? ok(sentCount(init)) : status(500)));
  const { box, timers } = make({ fetchImpl: fetchImpl as any });
  box.enqueue(rec());
  await timers.fire();
  for (let i = 0; i < 9; i++) await timers.fire();
  expect(timers.delays).toEqual([10_000, 10_000, 20_000, 40_000, 80_000, 160_000, 320_000, 600_000, 600_000, 600_000, 600_000]);
  up = true;
  await timers.fire();
  expect(box.pending()).toHaveLength(0);
  expect(timers.pending).toHaveLength(0);
  up = false;
  box.enqueue(rec());
  await timers.fire();
  expect(timers.delays.slice(-2)).toEqual([10_000, 10_000]);
});

test("Retry-After on 429 and 503 is honoured and capped", async () => {
  const replies = [status(429, "30"), status(503, "99999")];
  const { box, timers } = make({ fetchImpl: (async () => replies.shift()!) as any });
  box.enqueue(rec());
  await timers.fire();
  await timers.fire();
  expect(timers.delays).toEqual([10_000, 30_000, 600_000]);
});

test("401 notifies and pauses until the token changes", async () => {
  let token = "old";
  const fetchImpl = jest.fn(async (_u: string, init: any) => (init.headers.authorization === "Bearer old" ? status(401) : ok(sentCount(init))));
  const { box, timers } = make({ fetchImpl: fetchImpl as any, getToken: async () => token });
  box.enqueue(rec());
  expect(await box.flush()).toBe(0);
  expect(unauthorized).toHaveBeenCalledTimes(1);
  expect(timers.pending).toHaveLength(0);
  expect(await box.flush()).toBe(0);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  token = "new";
  expect(await box.flush()).toBe(1);
});

test("400 splits the batch and drops only the bad record; 413 splits; other 4xx keeps", async () => {
  const fetchImpl = jest.fn(async (_u: string, init: any) => {
    const evs = JSON.parse(init.body).events as Rec[];
    return evs.some((e) => e.name === "bad") ? status(400) : ok(evs.length);
  });
  const { box } = make({ fetchImpl: fetchImpl as any, autoFlush: false });
  ["a", "b", "bad", "c", "d"].forEach((n) => box.enqueue(rec(n)));
  expect(await box.flush()).toBe(4);
  expect(drops()).toEqual([[1, "bad_request"]]);

  box.configure({ fetchImpl: (async (_u: string, init: any) => (sentCount(init) > 1 ? status(413) : ok(1))) as any });
  ["a", "b", "c"].forEach((n) => box.enqueue(rec(n)));
  expect(await box.flush()).toBe(3);
  box.configure({ fetchImpl: (async () => status(422)) as any });
  box.enqueue(rec());
  expect(await box.flush()).toBe(0);
  expect(box.pending()).toHaveLength(1);
  expect(drops()).toEqual([[1, "bad_request"]]);
});

test("overflow and server rejections count as dropped", async () => {
  const { box } = make({ autoFlush: false, flushSize: 1e9, maxQueue: 3, fetchImpl: (async () => ok(1, [{ id: "x" }])) as any });
  ["a", "b", "c", "d"].forEach((n) => box.enqueue(rec(n)));
  expect(box.pending().map((r) => r.name)).toEqual(["b", "c", "d"]);
  expect(await box.flush()).toBe(3);
  expect(drops()).toEqual([
    [1, "overflow"],
    [1, "rejected"],
  ]);
});

test("nothing is sent and no timer armed in fixture mode", async () => {
  const fetchImpl = jest.fn(async () => ok(1));
  const { box, timers } = make({ fetchImpl: fetchImpl as any, useFixtures: true });
  box.enqueue(rec());
  expect(await box.start()).toBe(0);
  expect(await box.flush()).toBe(0);
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(timers.delays).toEqual([]);
  box.reset();
  expect(box.pending()).toEqual([]);
});
