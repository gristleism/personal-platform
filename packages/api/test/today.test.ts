import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TodaySummary,
  WIDGET_KEYCHAIN_SERVICE,
  WIDGET_TOKEN_CODE,
  WIDGET_TOKEN_KIND,
  WidgetSource,
} from "@platform/contracts";
import {
  TODAY_CACHE_CONTROL,
  createTodayRoute,
  errorHandler,
  etagMatches,
  todayEtag,
  widgetTokenRestriction,
  type PlatformEnv,
} from "../src";

const summary = (over: Partial<TodaySummary> = {}): TodaySummary => ({
  v: 1,
  app: { id: "demo-app", name: "Demo App", link: "demoapp://" },
  date: "2026-12-04",
  generatedAt: "2026-12-04T12:00:00.000Z",
  status: "6 min left",
  rings: [{ id: "minutes", label: "Minutes", value: 4, goal: 10, unit: "min" }],
  streak: { current: 3, countedToday: false },
  highlights: [{ id: "h1", text: "Something to see", priority: 2, at: "2026-12-04T11:00:00Z", link: "/today" }],
  ...over,
});

describe("TodaySummary contract", () => {
  it("accepts the spec's shape, also with no rings or highlights", () => {
    expect(TodaySummary.parse(summary())).toEqual(summary());
    expect(TodaySummary.safeParse(summary({ rings: [], highlights: [], status: undefined, streak: undefined })).success).toBe(true);
  });
  it.each([
    ["v 2", { v: 2 }],
    ["a bad date", { date: "2026-12-4" }],
    ["generatedAt not ISO", { generatedAt: "yesterday" }],
    ["a long status", { status: "x".repeat(61) }],
    ["four rings", { rings: Array(4).fill(summary().rings[0]) }],
    ["a zero goal", { rings: [{ id: "r", label: "R", value: 1, goal: 0, unit: "min" }] }],
    ["a negative value", { rings: [{ id: "r", label: "R", value: -1, goal: 1, unit: "min" }] }],
    ["a long ring label", { rings: [{ id: "r", label: "x".repeat(25), value: 1, goal: 1, unit: "min" }] }],
    ["a long unit", { rings: [{ id: "r", label: "R", value: 1, goal: 1, unit: "x".repeat(9) }] }],
    ["six highlights", { highlights: Array(6).fill(summary().highlights[0]) }],
    ["a long highlight", { highlights: [{ id: "h", text: "x".repeat(81), priority: 0 }] }],
    ["priority 4", { highlights: [{ id: "h", text: "t", priority: 4 }] }],
    ["a fractional streak", { streak: { current: 1.5, countedToday: true } }],
    ["a bad app id", { app: { id: "Demo App", name: "Demo" } }],
  ])("rejects %s", (_name, over) => {
    expect(TodaySummary.safeParse({ ...summary(), ...over }).success).toBe(false);
  });
  it("exports the widget constants and source shape", () => {
    expect([WIDGET_TOKEN_KIND, WIDGET_TOKEN_CODE, WIDGET_KEYCHAIN_SERVICE]).toEqual(["widget", "wdg", "personal.widget.sources"]);
    const src = { appId: "demo-app", name: "Demo App", baseUrl: "https://demo.example", token: "da_wdg_x", scheme: "demoapp" };
    expect(WidgetSource.parse(src)).toEqual(src);
    expect(WidgetSource.safeParse({ ...src, baseUrl: "not a url" }).success).toBe(false);
  });
});

describe("createTodayRoute", () => {
  afterEach(() => vi.restoreAllMocks());

  function makeApp(build: () => Promise<TodaySummary>) {
    const app = new Hono<PlatformEnv>();
    app.route("/v1/today", createTodayRoute(build));
    app.onError(errorHandler);
    // No DB binding: the error log write fails and is logged, the answer is still 500.
    const env = { DB: undefined } as unknown as PlatformEnv["Bindings"];
    return (headers: Record<string, string> = {}) => app.request("/v1/today", { headers }, env);
  }

  it("answers the summary with cache headers and an ETag", async () => {
    const get = makeApp(async () => summary());
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe(TODAY_CACHE_CONTROL);
    expect(res.headers.get("ETag")).toBe(await todayEtag(TodaySummary.parse(summary())));
    expect(await res.json()).toEqual(summary());
  });

  it("answers 304 on a matching If-None-Match, also when only generatedAt changed", async () => {
    let n = 0;
    const get = makeApp(async () => summary({ generatedAt: `2026-12-04T12:00:0${n++}.000Z` }));
    const etag = (await get()).headers.get("ETag")!;
    const res = await get({ "If-None-Match": `W/${etag}` });
    expect(res.status).toBe(304);
    expect(res.headers.get("ETag")).toBe(etag);
    expect(res.headers.get("Cache-Control")).toBe(TODAY_CACHE_CONTROL);
    expect(await res.text()).toBe("");
  });

  it("answers 200 when the content changed", async () => {
    let status = "6 min left";
    const get = makeApp(async () => summary({ status }));
    const etag = (await get()).headers.get("ETag")!;
    status = "Done today";
    const res = await get({ "If-None-Match": etag });
    expect(res.status).toBe(200);
    expect(res.headers.get("ETag")).not.toBe(etag);
  });

  it("logs today_invalid and answers 500 for a summary that breaks the contract", async () => {
    const logs: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => void logs.push(line));
    const get = makeApp(async () => summary({ status: "x".repeat(61) }));
    const res = await get();
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: "internal_error" });
    const invalid = logs.map((l) => JSON.parse(l)).find((l) => l.msg === "today_invalid");
    expect(invalid.issues[0].path).toBe("status");
  });

  it("etagMatches handles lists and *", () => {
    expect(etagMatches('"a", W/"b"', '"b"')).toBe(true);
    expect(etagMatches("*", '"b"')).toBe(true);
    expect(etagMatches('"a"', '"b"')).toBe(false);
    expect(etagMatches(undefined, '"b"')).toBe(false);
  });
});

describe("widgetTokenRestriction", () => {
  const app = new Hono<PlatformEnv>();
  app.use("*", async (c, next) => {
    c.set("auth", { tokenId: "t", kind: c.req.header("x-kind") ?? "device" });
    return next();
  });
  app.use("/v1/*", widgetTokenRestriction());
  app.all("*", (c) => c.text("ok"));
  const call = (method: string, path: string, kind: string) => app.request(path, { method, headers: { "x-kind": kind } });

  it("allows widget tokens only GET /v1/today", async () => {
    expect((await call("GET", "/v1/today", "widget")).status).toBe(200);
    expect((await call("GET", "/v1/today/", "widget")).status).toBe(200);
    expect((await call("POST", "/v1/today", "widget")).status).toBe(403);
    expect((await call("GET", "/v1/me", "widget")).status).toBe(403);
    expect((await call("POST", "/v1/auth/tokens", "widget")).status).toBe(403);
  });
  it("leaves other kinds alone", async () => {
    expect((await call("GET", "/v1/me", "device")).status).toBe(200);
    expect((await call("POST", "/v1/auth/tokens", "service")).status).toBe(200);
  });
});
