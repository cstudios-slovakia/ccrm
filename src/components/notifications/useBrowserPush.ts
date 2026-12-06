import { useCallback, useEffect, useState } from "react";
import {
  getBrowserNotificationPermission,
  registerWebPushSubscription,
  requestBrowserNotificationPermission,
  sendTestPushNotification,
  unregisterWebPushSubscription,
  type NotificationPermissionState,
  type PushUserIdentity,
} from "../../utils/browserNotifications";
import {
  NOTIF_DEVICE_EVENT,
  browserPushOptedOut,
  browserPushStatus,
  inAppAlertsEnabled,
  pushTestOutcome,
  setBrowserPushOptedOut,
  setInAppAlertsEnabled,
  type BrowserPushStatus,
  type PushTestOutcome,
} from "../../utils/notificationDevice";

const pushSupported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window;

const readSubscribed = async (): Promise<boolean> => {
  if (!pushSupported()) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return !!(reg && (await reg.pushManager.getSubscription()));
  } catch {
    return false;
  }
};

/** The two per-browser notification switches and their tests. */
export function useBrowserPush(user?: PushUserIdentity | null) {
  const [permission, setPermission] = useState<NotificationPermissionState>(() => getBrowserNotificationPermission());
  const [subscribed, setSubscribed] = useState(false);
  const [optedOut, setOptedOut] = useState(() => browserPushOptedOut());
  const [inApp, setInApp] = useState(() => inAppAlertsEnabled());
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setPermission(getBrowserNotificationPermission());
    setOptedOut(browserPushOptedOut());
    setInApp(inAppAlertsEnabled());
    setSubscribed(await readSubscribed());
  }, []);

  useEffect(() => {
    void refresh();
    const onChange = () => void refresh();
    window.addEventListener("focus", onChange);
    window.addEventListener(NOTIF_DEVICE_EVENT, onChange);
    return () => {
      window.removeEventListener("focus", onChange);
      window.removeEventListener(NOTIF_DEVICE_EVENT, onChange);
    };
  }, [refresh]);

  const status: BrowserPushStatus = browserPushStatus({ permission, pushSupported: pushSupported(), subscribed, optedOut });

  /** Turns browser push on (asks for permission, saves the subscription) or off (removes it here only). */
  const setPushEnabled = useCallback(
    async (on: boolean): Promise<boolean> => {
      setBusy(true);
      try {
        if (on) {
          const granted = await requestBrowserNotificationPermission(user);
          if (granted) await registerWebPushSubscription(user);
        } else {
          setBrowserPushOptedOut(true);
          await unregisterWebPushSubscription();
        }
      } finally {
        await refresh();
        // Other readers of this state (the Push column of the preferences table) re-read too.
        window.dispatchEvent(new CustomEvent(NOTIF_DEVICE_EVENT));
        setBusy(false);
      }
      return on ? (await readSubscribed()) && getBrowserNotificationPermission() === "granted" : true;
    },
    [user, refresh]
  );

  const setInAppEnabled = useCallback((on: boolean) => {
    setInAppAlertsEnabled(on);
    setInApp(on);
  }, []);

  /** Sends a real push through the server to this user's browsers, the same path a task update takes. */
  const sendPushTest = useCallback(async (): Promise<PushTestOutcome> => {
    setBusy(true);
    try {
      if (!(await readSubscribed())) await registerWebPushSubscription(user);
      return pushTestOutcome(await sendTestPushNotification(user));
    } finally {
      await refresh();
      setBusy(false);
    }
  }, [user, refresh]);

  return { permission, status, busy, inApp, setInAppEnabled, setPushEnabled, sendPushTest };
}
