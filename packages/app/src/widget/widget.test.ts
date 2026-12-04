import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import {
  WIDGET_RELOAD_THROTTLE_MS,
  _resetWidgetReload,
  clearWidgetSource,
  readWidgetSource,
  registerWidgetSource,
  reloadWidgets,
  setWidgetReloader,
} from "./index";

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

const store = SecureStore as unknown as {
  __items: Map<string, string>;
  getItemAsync: jest.Mock;
  setItemAsync: jest.Mock;
  deleteItemAsync: jest.Mock;
};
const GROUP = "TEAM.net.example.shared";
const OPTIONS = { keychainService: "personal.widget.sources", accessGroup: GROUP, keychainAccessible: 0 };
const base = { appId: "demo-app", name: "Demo App", baseUrl: "https://demo.example", scheme: "demoapp", accessGroup: GROUP };

const setOS = (os: string) => Object.defineProperty(Platform, "OS", { value: os, configurable: true });
const originalOS = Platform.OS;

beforeEach(() => {
  setOS("ios");
  store.__items.clear();
  jest.clearAllMocks();
  _resetWidgetReload();
});
afterAll(() => setOS(originalOS));

describe("registerWidgetSource", () => {
  it("mints once and stores the source JSON under the shared service and group", async () => {
    const mintToken = jest.fn(async () => "da_wdg_secret");
    expect(await registerWidgetSource({ ...base, mintToken })).toBe("stored");
    expect(mintToken).toHaveBeenCalledTimes(1);
    expect(store.setItemAsync).toHaveBeenCalledWith("demo-app", expect.any(String), OPTIONS);
    const stored = JSON.parse(store.setItemAsync.mock.calls[0][1]);
    expect(stored).toEqual({ appId: "demo-app", name: "Demo App", baseUrl: "https://demo.example", token: "da_wdg_secret", scheme: "demoapp" });
    expect(await readWidgetSource("demo-app", GROUP)).toEqual(stored);

    expect(await registerWidgetSource({ ...base, mintToken })).toBe("kept");
    expect(mintToken).toHaveBeenCalledTimes(1);
  });

  it("mints again when the base url changed or the item is unreadable", async () => {
    const mintToken = jest.fn(async () => "t");
    await registerWidgetSource({ ...base, mintToken });
    expect(await registerWidgetSource({ ...base, baseUrl: "https://other.example", mintToken })).toBe("stored");
    store.__items.set(`${GROUP}|personal.widget.sources|demo-app`, "not json");
    expect(await registerWidgetSource({ ...base, mintToken })).toBe("stored");
    expect(mintToken).toHaveBeenCalledTimes(3);
  });

  it("reports a failed mint without storing", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(await registerWidgetSource({ ...base, mintToken: async () => Promise.reject(new Error("401")) })).toBe("failed");
    expect(store.setItemAsync).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it.each(["android", "web"])("does nothing on %s", async (os) => {
    setOS(os);
    const mintToken = jest.fn(async () => "t");
    expect(await registerWidgetSource({ ...base, mintToken })).toBe("unsupported");
    await clearWidgetSource("demo-app", GROUP);
    expect(mintToken).not.toHaveBeenCalled();
    expect(store.getItemAsync).not.toHaveBeenCalled();
    expect(store.deleteItemAsync).not.toHaveBeenCalled();
  });
});

describe("clearWidgetSource", () => {
  it("deletes the item with the same options and reloads", async () => {
    const reload = jest.fn();
    setWidgetReloader(reload);
    await registerWidgetSource({ ...base, mintToken: async () => "t" });
    _resetWidgetReload();
    setWidgetReloader(reload);
    reload.mockClear();
    await clearWidgetSource("demo-app", GROUP);
    expect(store.deleteItemAsync).toHaveBeenCalledWith("demo-app", OPTIONS);
    expect(await readWidgetSource("demo-app", GROUP)).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("reloadWidgets", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("is a no-op without a reloader", () => {
    expect(() => reloadWidgets()).not.toThrow();
  });

  it("runs at once, then at most once per 30 s with one trailing call", () => {
    let t = 1_000_000;
    _resetWidgetReload(() => t);
    const reload = jest.fn();
    setWidgetReloader(reload);
    reloadWidgets();
    expect(reload).toHaveBeenCalledTimes(1);
    t += 1000;
    reloadWidgets();
    reloadWidgets();
    expect(reload).toHaveBeenCalledTimes(1);
    t += WIDGET_RELOAD_THROTTLE_MS - 1000;
    jest.advanceTimersByTime(WIDGET_RELOAD_THROTTLE_MS - 1000);
    expect(reload).toHaveBeenCalledTimes(2);
    t += WIDGET_RELOAD_THROTTLE_MS;
    reloadWidgets();
    expect(reload).toHaveBeenCalledTimes(3);
  });
});
