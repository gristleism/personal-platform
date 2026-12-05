import { Platform } from "react-native";

/**
 * Local reminders with expo-notifications (no push), shared by the apps: permission, replacing the app's
 * scheduled reminders with a new plan (DATE triggers), and what happens when one is opened. Loaded lazily
 * (`require`), so Jest and the web bundle never touch the native module and an app without
 * expo-notifications never imports it unless it calls these. iOS and Android only; on web every call is
 * a no-op (`permission()` answers "denied").
 *
 * Each reminder carries `data.tag` = the app's tag, so `replace` cancels only the app's own reminders
 * (`cancel: "all"` cancels every scheduled notification of the app, for an app whose only notifications
 * these are).
 */

type N = typeof import("expo-notifications");

export type ReminderPermission = "granted" | "undetermined" | "denied";

export type LocalReminder = {
  /** Notification identifier: scheduling the same id again replaces it. */
  id: string;
  at: Date | number;
  title?: string;
  body: string;
  /** Extra data (the tag is added). */
  data?: Record<string, unknown>;
  /** A category registered with `setCategory` (action buttons). */
  categoryId?: string;
  /** Default true. */
  sound?: boolean;
};

export type OpenedReminder = {
  id: string;
  /** "expo.modules.notifications.actions.DEFAULT" for a plain tap, else the action's identifier. */
  actionId: string;
  data: Record<string, unknown>;
};

export type LocalRemindersOptions = {
  /** Marks this app's reminders (`data.tag`). */
  tag: string;
  /** Show a reminder that arrives while the app is open. Default false (the user is already here). */
  showInForeground?: boolean;
  /** Tests: the module and the platform. */
  load?: () => N;
  platform?: string;
};

export type LocalReminders = {
  permission(): Promise<ReminderPermission>;
  /** Asks (iOS: alert and sound, no badge); true when allowed. */
  request(): Promise<boolean>;
  /** Asks only while the answer is still undetermined; the resulting permission. */
  requestOnce(): Promise<ReminderPermission>;
  /** Registers action buttons for `categoryId` (once per id). */
  setCategory(categoryId: string, actions: { id: string; title: string; opensApp?: boolean }[]): Promise<void>;
  /** Cancels the app's reminders (by tag, or every one with `cancel: "all"`) and schedules `plan`. Returns how many were scheduled. */
  replace(plan: LocalReminder[], opts?: { cancel?: "tagged" | "all" }): Promise<number>;
  /** Cancels the app's reminders (by tag, or all). */
  cancel(opts?: { cancel?: "tagged" | "all" }): Promise<void>;
  /** Calls `cb` for the reminder that launched the app and every one opened while it runs (each once); returns the unsubscribe. */
  onOpened(cb: (opened: OpenedReminder) => void): () => void;
};

export const DEFAULT_ACTION = "expo.modules.notifications.actions.DEFAULT";

export function createLocalReminders(options: LocalRemindersOptions): LocalReminders {
  const { tag } = options;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const load = options.load ?? (() => require("expo-notifications") as N);
  const enabled = () => (options.platform ?? Platform.OS) !== "web";
  let handlerSet = false;
  const categories = new Map<string, Promise<unknown>>();

  const ensureHandler = (n: N) => {
    if (handlerSet) return;
    handlerSet = true;
    const show = options.showInForeground === true;
    n.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false }),
    });
  };

  const isOurs = (data: unknown): data is Record<string, unknown> => !!data && typeof data === "object" && (data as { tag?: unknown }).tag === tag;

  async function cancel(opts: { cancel?: "tagged" | "all" } = {}): Promise<void> {
    if (!enabled()) return;
    const n = load();
    if (opts.cancel === "all") {
      await n.cancelAllScheduledNotificationsAsync().catch(() => undefined);
      return;
    }
    const all = await n.getAllScheduledNotificationsAsync().catch(() => []);
    for (const s of all) if (isOurs(s.content.data)) await n.cancelScheduledNotificationAsync(s.identifier).catch(() => undefined);
  }

  return {
    async permission() {
      if (!enabled()) return "denied";
      try {
        const n = load();
        const p = await n.getPermissionsAsync();
        if (p.granted || p.ios?.status === n.IosAuthorizationStatus.PROVISIONAL) return "granted";
        return p.canAskAgain ? "undetermined" : "denied";
      } catch {
        return "denied";
      }
    },
    async request() {
      if (!enabled()) return false;
      try {
        const n = load();
        const p = await n.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
        return p.granted || p.ios?.status === n.IosAuthorizationStatus.PROVISIONAL;
      } catch {
        return false;
      }
    },
    async requestOnce() {
      const now = await this.permission();
      if (now !== "undetermined") return now;
      return (await this.request()) ? "granted" : this.permission();
    },
    async setCategory(categoryId, actions) {
      if (!enabled()) return;
      const n = load();
      let ready = categories.get(categoryId);
      if (!ready) {
        ready = n.setNotificationCategoryAsync(
          categoryId,
          actions.map((a) => ({ identifier: a.id, buttonTitle: a.title, options: { opensAppToForeground: a.opensApp !== false } })),
        );
        categories.set(categoryId, ready);
      }
      await ready;
    },
    async replace(plan, opts = {}) {
      if (!enabled()) return 0;
      const n = load();
      ensureHandler(n);
      await cancel(opts);
      let scheduled = 0;
      for (const r of plan) {
        const ok = await n
          .scheduleNotificationAsync({
            identifier: r.id,
            content: {
              ...(r.title ? { title: r.title } : {}),
              body: r.body,
              ...(r.sound === false ? {} : { sound: "default" }),
              data: { ...r.data, tag },
              ...(r.categoryId ? { categoryIdentifier: r.categoryId } : {}),
            },
            trigger: { type: n.SchedulableTriggerInputTypes.DATE, date: new Date(r.at) },
          })
          .then(
            () => true,
            () => false,
          );
        if (ok) scheduled++;
      }
      return scheduled;
    },
    cancel,
    onOpened(cb) {
      if (!enabled()) return () => undefined;
      const n = load();
      ensureHandler(n);
      const seen = new Set<string>();
      const handle = (res: import("expo-notifications").NotificationResponse | null) => {
        const req = res?.notification.request;
        if (!res || !req || !isOurs(req.content.data)) return;
        const key = `${req.identifier}|${res.actionIdentifier}|${res.notification.date}`;
        if (seen.has(key)) return;
        seen.add(key);
        cb({ id: req.identifier, actionId: res.actionIdentifier, data: req.content.data });
        // So the next launch does not report it again.
        void n.clearLastNotificationResponseAsync().catch(() => undefined);
      };
      void n.getLastNotificationResponseAsync().then(handle, () => undefined);
      const sub = n.addNotificationResponseReceivedListener(handle);
      return () => sub.remove();
    },
  };
}
