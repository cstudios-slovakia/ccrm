// Per-browser notification switches. Two channels that used to be mixed up:
//  - in-app alerts: the toast + chime shown while the app is open, when a new
//    notification arrives in the bell list;
//  - browser (system) notifications: Web Push through the service worker, shown by
//    the operating system even when the app is closed.
// Both are device settings: a phone and a desktop are switched independently, and
// browser push is bound to this browser's push subscription anyway.

import type { NotificationPermissionState } from "./browserNotifications.ts";

const INAPP_KEY = "kprnq_inapp_alerts";
const PUSH_OFF_KEY = "kprnq_push_device_off";
export const NOTIF_DEVICE_EVENT = "kprnq:notif-device-change";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const store = (): Store | null => {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
};

const announce = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(NOTIF_DEVICE_EVENT));
};

/** In-app toast + chime for new notifications. On unless switched off on this device. */
export const inAppAlertsEnabled = (s: Store | null = store()): boolean => s?.getItem(INAPP_KEY) !== "off";

export const setInAppAlertsEnabled = (on: boolean, s: Store | null = store()): void => {
  if (!s) return;
  if (on) s.removeItem(INAPP_KEY);
  else s.setItem(INAPP_KEY, "off");
  announce();
};

/** True when the user switched browser push off here; the app then never re-subscribes on its own. */
export const browserPushOptedOut = (s: Store | null = store()): boolean => s?.getItem(PUSH_OFF_KEY) === "1";

export const setBrowserPushOptedOut = (off: boolean, s: Store | null = store()): void => {
  if (!s) return;
  if (off) s.setItem(PUSH_OFF_KEY, "1");
  else s.removeItem(PUSH_OFF_KEY);
  announce();
};

export type BrowserPushStatus = "on" | "off" | "blocked" | "unsupported";

/**
 * What the browser-notification switch shows. Permission alone is not "on": the
 * server can only reach this browser through a saved push subscription, and the
 * user may have switched it off here while the permission stays granted.
 */
export const browserPushStatus = (p: {
  permission: NotificationPermissionState;
  pushSupported: boolean;
  subscribed: boolean;
  optedOut: boolean;
}): BrowserPushStatus => {
  if (p.permission === "unsupported" || !p.pushSupported) return "unsupported";
  if (p.permission === "denied") return "blocked";
  if (p.permission === "granted" && p.subscribed && !p.optedOut) return "on";
  return "off";
};

export interface PushTestResult {
  success?: boolean;
  result?: { sent?: number; failed?: number; total?: number };
  error?: string;
}

export type PushTestOutcome = "delivered" | "no-device" | "failed";

/** Reads the server's answer to a test push. */
export const pushTestOutcome = (r: PushTestResult | null | undefined): PushTestOutcome => {
  if (!r || !r.success || !r.result) return "failed";
  if ((r.result.sent ?? 0) > 0) return "delivered";
  return (r.result.total ?? 0) === 0 ? "no-device" : "failed";
};
