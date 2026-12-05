import * as SecureStore from "expo-secure-store";
import { createSession } from "../auth/session";
import { _resetWidgetReload, reloadWidgets } from "./sources";
import { mintWidgetToken, startWidget, widgetActive } from "./start";
import { reloadWidgetTimelines } from "./reload";

jest.mock("expo-secure-store", () => {
  const items = new Map<string, string>();
  const k = (key: string, o?: { keychainService?: string; accessGroup?: string }) => `${o?.accessGroup}|${o?.keychainService}|${key}`;
  return {
    AFTER_FIRST_UNLOCK: 0,
    __items: items,
    getItemAsync: jest.fn(async (key: string, o: any) => items.get(k(key, o)) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string, o: any) => void items.set(k(key, o), value)),
    deleteItemAsync: jest.fn(async (key: string, o: any) => void items.delete(k(key, o))),
  };
});

const store = SecureStore as unknown as { __items: Map<string, string>; setItemAsync: jest.Mock; deleteItemAsync: jest.Mock };
const BASE = "https://api.example";
const GROUP = "TEAM.net.example.shared";
const CONFIG = { appId: "demo-app", name: "Demo App", scheme: "demoapp://", accessGroup: GROUP };
const deps = (over: Record<string, unknown> = {}) => ({
  platform: "ios",
  baseUrl: BASE,
  useFixtures: false,
  getToken: async (): Promise<string | null> => "demo_dev_x",
  fetchImpl: jest.fn(async () => ({ status: 201, json: async () => ({ token: "demo_wdg_y", kind: "widget" }) })) as any,
  ...over,
});

beforeEach(() => {
  store.__items.clear();
  jest.clearAllMocks();
  _resetWidgetReload();
});

describe("mintWidgetToken", () => {
  it("posts a widget token request with the device token", async () => {
    const d = deps();
    expect(await mintWidgetToken(d)).toBe("demo_wdg_y");
    const [url, init] = d.fetchImpl.mock.calls[0];
    expect(url).toBe(`${BASE}/v1/auth/tokens`);
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe("Bearer demo_dev_x");
    expect(JSON.parse(init.body)).toEqual({ name: "Home widget", kind: "widget" });
  });

  it("fails without a token or on a refusal", async () => {
    await expect(mintWidgetToken(deps({ getToken: async () => null }))).rejects.toThrow("Not signed in");
    const refused = deps({ fetchImpl: jest.fn(async () => ({ status: 403, json: async () => ({ error: "forbidden" }) })) });
    await expect(mintWidgetToken(refused)).rejects.toMatchObject({ status: 403 });
  });
});

describe("startWidget", () => {
  it("is active on iOS outside fixture mode only", () => {
    expect(widgetActive(deps())).toBe(true);
    expect(widgetActive(deps({ platform: "web" }))).toBe(false);
    expect(widgetActive(deps({ platform: "android" }))).toBe(false);
    expect(widgetActive(deps({ useFixtures: true }))).toBe(false);
  });

  it("stores the source once and removes it once the token is gone", async () => {
    const d = deps();
    const w = startWidget(CONFIG, d);
    try {
      expect(await w.register()).toBe("stored");
      expect(store.setItemAsync).toHaveBeenCalledWith("demo-app", expect.any(String), expect.objectContaining({ accessGroup: GROUP, keychainService: "personal.widget.sources" }));
      expect(JSON.parse(store.setItemAsync.mock.calls[0][1])).toEqual({ appId: "demo-app", name: "Demo App", baseUrl: BASE, token: "demo_wdg_y", scheme: "demoapp://" });
      expect(await w.register()).toBe("kept");
      expect(d.fetchImpl).toHaveBeenCalledTimes(1);
      expect(await w.clearIfSignedOut()).toBe(false);
      expect(store.__items.size).toBe(1);
    } finally {
      w.stop();
    }
    const out = startWidget(CONFIG, deps({ getToken: async () => null }));
    try {
      expect(await out.clearIfSignedOut()).toBe(true);
      expect(store.deleteItemAsync).toHaveBeenCalledWith("demo-app", expect.objectContaining({ accessGroup: GROUP }));
      expect(store.__items.size).toBe(0);
    } finally {
      out.stop();
    }
  });

  it("does nothing on web, Android or in fixture mode", async () => {
    for (const over of [{ platform: "web" }, { platform: "android" }, { useFixtures: true }]) {
      const d = deps(over);
      const w = startWidget({ ...CONFIG, reloader: jest.fn() }, d);
      expect(await w.register()).toBe("unsupported");
      expect(await w.clearIfSignedOut()).toBe(false);
      expect(d.fetchImpl).not.toHaveBeenCalled();
      w.stop();
    }
    expect(store.setItemAsync).not.toHaveBeenCalled();
  });

  it("runs from the session's hooks", async () => {
    let token: string | null = null;
    const d = deps({ getToken: async () => token });
    const w = startWidget(CONFIG, d);
    const session = createSession({
      useFixtures: false,
      getToken: async () => token,
      setToken: async (t) => void (token = t),
      clearToken: async () => void (token = null),
    });
    const settle = () => new Promise((r) => setTimeout(r, 0));
    try {
      await session.signIn("demo_dev_x");
      await settle();
      expect(store.__items.size).toBe(1);
      await session.signOut();
      await settle();
      expect(store.__items.size).toBe(0);
    } finally {
      w.stop();
    }
    await session.signIn("demo_dev_x");
    await settle();
    expect(store.__items.size).toBe(0);
  });

  it("plugs the reloader in, throttled, and unplugs it on stop", () => {
    jest.useFakeTimers();
    try {
      const reloader = jest.fn();
      const w = startWidget({ ...CONFIG, reloader }, deps());
      reloadWidgets();
      reloadWidgets();
      expect(reloader).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(30_000);
      expect(reloader).toHaveBeenCalledTimes(2);
      w.stop();
      jest.advanceTimersByTime(30_000);
      reloadWidgets();
      expect(reloader).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("reloadWidgetTimelines", () => {
  it("asks WidgetKit on iOS only and never throws", () => {
    const reloadWidget = jest.fn();
    expect(reloadWidgetTimelines({ platform: "ios", loadModule: () => ({ ExtensionStorage: { reloadWidget } }) })).toBe(true);
    expect(reloadWidget).toHaveBeenCalledTimes(1);
    expect(reloadWidgetTimelines({ platform: "web", loadModule: () => ({ ExtensionStorage: { reloadWidget } }) })).toBe(false);
    expect(reloadWidget).toHaveBeenCalledTimes(1);
    const broken = () => {
      throw new Error("no native module");
    };
    expect(reloadWidgetTimelines({ platform: "ios", loadModule: broken })).toBe(false);
  });
});
