import { createLocalReminders } from "./index";

function fakeNotifications() {
  const scheduled: { identifier: string; content: any; trigger: any }[] = [];
  let listener: ((r: any) => void) | undefined;
  const n: any = {
    scheduled,
    IosAuthorizationStatus: { PROVISIONAL: 3 },
    SchedulableTriggerInputTypes: { DATE: "date" },
    perm: { granted: false, canAskAgain: true, status: "undetermined" },
    last: null as any,
    getPermissionsAsync: jest.fn(async () => n.perm),
    requestPermissionsAsync: jest.fn(async () => (n.perm = { granted: true, canAskAgain: true, status: "granted" })),
    setNotificationHandler: jest.fn(),
    setNotificationCategoryAsync: jest.fn(async () => null),
    getAllScheduledNotificationsAsync: jest.fn(async () => scheduled.map((s) => ({ identifier: s.identifier, content: s.content }))),
    cancelScheduledNotificationAsync: jest.fn(async (id: string) => {
      const i = scheduled.findIndex((s) => s.identifier === id);
      if (i >= 0) scheduled.splice(i, 1);
    }),
    cancelAllScheduledNotificationsAsync: jest.fn(async () => void scheduled.splice(0)),
    scheduleNotificationAsync: jest.fn(async (req: any) => {
      const i = scheduled.findIndex((s) => s.identifier === req.identifier);
      if (i >= 0) scheduled.splice(i, 1);
      scheduled.push(req);
      return req.identifier;
    }),
    getLastNotificationResponseAsync: jest.fn(async () => n.last),
    clearLastNotificationResponseAsync: jest.fn(async () => void (n.last = null)),
    addNotificationResponseReceivedListener: jest.fn((fn: (r: any) => void) => {
      listener = fn;
      return { remove: () => (listener = undefined) };
    }),
    respond: (r: any) => listener?.(r),
  };
  return n;
}
const response = (identifier: string, data: any, actionIdentifier = "expo.modules.notifications.actions.DEFAULT", date = 1) => ({
  actionIdentifier,
  notification: { date, request: { identifier, content: { data } } },
});
const tick = () => new Promise((r) => setTimeout(r, 0));

test("permission and asking once", async () => {
  const n = fakeNotifications();
  const r = createLocalReminders({ tag: "demo", load: () => n, platform: "ios" });
  expect(await r.permission()).toBe("undetermined");
  expect(await r.requestOnce()).toBe("granted");
  expect(await r.requestOnce()).toBe("granted");
  expect(n.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  n.perm = { granted: false, canAskAgain: false };
  expect(await r.permission()).toBe("denied");
  n.perm = { granted: false, canAskAgain: true, ios: { status: 3 } };
  expect(await r.permission()).toBe("granted");
});

test("replace cancels only the tagged reminders (or all) and schedules DATE triggers", async () => {
  const n = fakeNotifications();
  n.scheduled.push({ identifier: "other", content: { data: { tag: "else" } }, trigger: {} });
  const r = createLocalReminders({ tag: "demo", load: () => n, platform: "ios" });
  const at = new Date("2026-12-05T20:00:00Z");
  expect(await r.replace([{ id: "demo.1", at, title: "T", body: "B", data: { date: "2026-12-05" }, categoryId: "cat" }])).toBe(1);
  expect(n.scheduled.map((s: any) => s.identifier)).toEqual(["other", "demo.1"]);
  expect(n.scheduled[1]).toEqual({
    identifier: "demo.1",
    content: { title: "T", body: "B", sound: "default", data: { date: "2026-12-05", tag: "demo" }, categoryIdentifier: "cat" },
    trigger: { type: "date", date: at },
  });
  expect(n.setNotificationHandler).toHaveBeenCalledTimes(1);
  await r.replace([{ id: "demo.2", at: at.getTime(), body: "B2", sound: false }]);
  expect(n.scheduled.map((s: any) => s.identifier)).toEqual(["other", "demo.2"]);
  await r.replace([], { cancel: "all" });
  expect(n.scheduled).toEqual([]);
});

test("categories are registered once", async () => {
  const n = fakeNotifications();
  const r = createLocalReminders({ tag: "demo", load: () => n, platform: "ios" });
  await r.setCategory("session", [{ id: "done", title: "Done" }]);
  await r.setCategory("session", [{ id: "done", title: "Done" }]);
  expect(n.setNotificationCategoryAsync).toHaveBeenCalledTimes(1);
  expect(n.setNotificationCategoryAsync).toHaveBeenCalledWith("session", [{ identifier: "done", buttonTitle: "Done", options: { opensAppToForeground: true } }]);
});

test("opened reminders: the launching one and later ones, ours only, each once", async () => {
  const n = fakeNotifications();
  n.last = response("demo.1", { tag: "demo", date: "d1" });
  const r = createLocalReminders({ tag: "demo", load: () => n, platform: "ios" });
  const seen: any[] = [];
  const off = r.onOpened((o) => seen.push(o));
  await tick();
  n.respond(response("demo.1", { tag: "demo", date: "d1" }));
  n.respond(response("other", { tag: "else" }));
  n.respond(response("demo.2", { tag: "demo" }, "done", 2));
  expect(seen).toEqual([
    { id: "demo.1", actionId: "expo.modules.notifications.actions.DEFAULT", data: { tag: "demo", date: "d1" } },
    { id: "demo.2", actionId: "done", data: { tag: "demo" } },
  ]);
  expect(n.clearLastNotificationResponseAsync).toHaveBeenCalled();
  off();
  n.respond(response("demo.3", { tag: "demo" }));
  expect(seen).toHaveLength(2);
});

test("web does nothing", async () => {
  const load = jest.fn();
  const r = createLocalReminders({ tag: "demo", load, platform: "web" });
  expect(await r.permission()).toBe("denied");
  expect(await r.replace([{ id: "x", at: 0, body: "b" }])).toBe(0);
  r.onOpened(() => undefined)();
  expect(load).not.toHaveBeenCalled();
});
