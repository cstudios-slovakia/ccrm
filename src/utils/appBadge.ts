import { useEffect } from "react";

type BadgeNavigator = Navigator & {
  setAppBadge?: (count?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

/** Badging API: the number on the installed app's taskbar / dock icon. */
export const isAppBadgeSupported = (): boolean =>
  typeof navigator !== "undefined" && typeof (navigator as BadgeNavigator).setAppBadge === "function";

/** Sets the badge, or clears it at 0 / `null`. Never throws: it is decoration. */
export const applyAppBadge = async (count: number | null): Promise<void> => {
  if (!isAppBadgeSupported()) return;
  const nav = navigator as BadgeNavigator;
  try {
    if (count && count > 0) await nav.setAppBadge!(count);
    else if (typeof nav.clearAppBadge === "function") await nav.clearAppBadge();
    else await nav.setAppBadge!(0); // 0 clears it, per the spec
  } catch {
    /* denied, or not an installed app */
  }
};

/** Tag of the periodic background sync that refreshes the badge in `public/sw.js`. */
export const BADGE_SYNC_TAG = "ccrm-unread-badge";
/** A wish, not a schedule: the browser wakes the worker as often as it sees fit (often hours). */
export const BADGE_SYNC_MIN_INTERVAL_MS = 60 * 60 * 1000;

type PeriodicSyncManager = {
  getTags: () => Promise<string[]>;
  register: (tag: string, options?: { minInterval: number }) => Promise<void>;
};

/**
 * Asks the browser to wake the service worker now and then, so the badge also
 * catches up while every window is closed (read on another device, no push since).
 * Only installed Chrome / Edge apps get the permission, and only they show a badge;
 * everywhere else this does nothing. Never throws.
 */
export const registerBadgeSync = async (): Promise<boolean> => {
  if (!isAppBadgeSupported() || !("serviceWorker" in navigator)) return false;
  try {
    const registration = await navigator.serviceWorker.ready;
    const periodicSync = (registration as ServiceWorkerRegistration & { periodicSync?: PeriodicSyncManager }).periodicSync;
    if (!periodicSync) return false;
    if (navigator.permissions?.query) {
      const status = await navigator.permissions.query({ name: "periodic-background-sync" as PermissionName });
      if (status.state !== "granted") return false;
    }
    const tags = await periodicSync.getTags();
    if (!tags.includes(BADGE_SYNC_TAG)) {
      await periodicSync.register(BADGE_SYNC_TAG, { minInterval: BADGE_SYNC_MIN_INTERVAL_MS });
    }
    return true;
  } catch {
    return false; // not installed, denied, or no service worker
  }
};

/**
 * Keeps the app badge equal to `count`. `null` (signed out, no task access,
 * mini window) clears it — a stale number for a signed-out user would be wrong.
 */
export const useAppBadge = (count: number | null): void => {
  useEffect(() => {
    void applyAppBadge(count);
  }, [count]);
  const signedIn = count !== null;
  useEffect(() => {
    if (signedIn) void registerBadgeSync();
  }, [signedIn]);
  useEffect(() => () => void applyAppBadge(null), []);
};
