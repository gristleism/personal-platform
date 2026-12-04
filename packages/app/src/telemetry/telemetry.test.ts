import { _resetTelemetry, configureTelemetry, exposeTelemetryAs, flush, getEvents, getPendingCount, mark } from "./index";
jest.mock("../http/client", () => ({ notifyUnauthorized: jest.fn(), fixturesForced: () => process.env.EXPO_PUBLIC_USE_FIXTURES === "1" }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { notifyUnauthorized } = require("../http/client") as { notifyUnauthorized: jest.Mock };

beforeEach(() => {
  _resetTelemetry();
  notifyUnauthorized.mockClear();
});

test("mark buffers events and exposes them on window", () => {
  (globalThis as any).window = {};
  _resetTelemetry();
  mark("x", 1.5, { a: "b" });
  expect(getEvents()).toHaveLength(1);
  expect((globalThis as any).window.__APP_TELEMETRY__).toHaveLength(1);
  exposeTelemetryAs("__BE_TELEMETRY__");
  expect((globalThis as any).window.__APP_TELEMETRY__).toBeUndefined();
  expect((globalThis as any).window.__BE_TELEMETRY__).toHaveLength(1);
  exposeTelemetryAs("__APP_TELEMETRY__");
  expect(getEvents()[0]).toMatchObject({ name: "x", value: 1.5, tags: { a: "b" } });
  delete (globalThis as any).window;
});

test("flush posts batch with bearer token and clears pending", async () => {
  const fetchImpl = jest.fn(async () => ({ ok: true, status: 200 }) as Response);
  configureTelemetry({ baseUrl: "https://api.test", fetchImpl: fetchImpl as any, getToken: async () => "t", autoFlush: false });
  mark("a", 1);
  mark("b", 2);
  expect(await flush()).toBe(2);
  const [url, init] = fetchImpl.mock.calls[0] as any;
  expect(url).toBe("https://api.test/v1/telemetry");
  expect(init.headers.authorization).toBe("Bearer t");
  expect(JSON.parse(init.body).events).toHaveLength(2);
  expect(getPendingCount()).toBe(0);
});

test("flush without token or url is a no-op; failure keeps events pending", async () => {
  configureTelemetry({ baseUrl: "https://api.test", getToken: async () => null, autoFlush: false });
  mark("a", 1);
  expect(await flush()).toBe(0);
  expect(getPendingCount()).toBe(1);
  configureTelemetry({ getToken: async () => "t", fetchImpl: (async () => ({ ok: false, status: 500 })) as any });
  expect(await flush()).toBe(0);
  expect(getPendingCount()).toBe(1);
});

const res = (code: number) => ({ ok: code >= 200 && code < 300, status: code }) as Response;

test("a 400 drops the batch; 500, 429 and network errors keep it", async () => {
  const replies: (() => Response)[] = [() => res(400), () => res(500), () => res(429), () => { throw new TypeError("offline"); }, () => res(200)];
  const fetchImpl = jest.fn(async () => replies.shift()!());
  configureTelemetry({ baseUrl: "https://api.test", fetchImpl: fetchImpl as any, getToken: async () => "t", autoFlush: false });
  mark("a", 1);
  expect(await flush()).toBe(0);
  expect(getPendingCount()).toBe(0); // dropped
  mark("b", 1);
  for (let i = 0; i < 3; i++) {
    expect(await flush()).toBe(0);
    expect(getPendingCount()).toBe(1);
  }
  expect(await flush()).toBe(1);
  expect(getPendingCount()).toBe(0);
});

test("retry timer doubles up to 10 minutes", async () => {
  const delays: number[] = [];
  const fetchImpl = jest.fn(async () => res(500));
  configureTelemetry({
    baseUrl: "https://api.test",
    fetchImpl: fetchImpl as any,
    getToken: async () => "t",
    setTimer: (_fn, ms) => (delays.push(ms), delays.length),
    clearTimer: () => {},
  });
  mark("a", 1);
  for (let i = 0; i < 9; i++) await flush();
  expect(delays[0]).toBe(5000);
  expect(delays.slice(1, 4)).toEqual([10_000, 20_000, 40_000]);
  expect(Math.max(...delays)).toBe(600_000);
});

test("401 notifies and pauses until the token changes", async () => {
  let token = "old";
  const fetchImpl = jest.fn(async (_u: string, init: any) => res(init.headers.authorization === "Bearer old" ? 401 : 200));
  configureTelemetry({ baseUrl: "https://api.test", fetchImpl: fetchImpl as any, getToken: async () => token, autoFlush: false });
  mark("a", 1);
  expect(await flush()).toBe(0);
  expect(notifyUnauthorized).toHaveBeenCalledTimes(1);
  expect(await flush()).toBe(0);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(getPendingCount()).toBe(1);
  token = "new";
  expect(await flush()).toBe(1);
});
