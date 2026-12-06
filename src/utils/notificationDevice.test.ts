import { test } from "node:test";
import assert from "node:assert/strict";
import {
  browserPushOptedOut,
  browserPushStatus,
  inAppAlertsEnabled,
  pushTestOutcome,
  setBrowserPushOptedOut,
  setInAppAlertsEnabled,
} from "./notificationDevice.ts";

const memStore = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};

test("in-app alerts default on and switch off and back", () => {
  const s = memStore();
  assert.equal(inAppAlertsEnabled(s), true);
  setInAppAlertsEnabled(false, s);
  assert.equal(inAppAlertsEnabled(s), false);
  setInAppAlertsEnabled(true, s);
  assert.equal(inAppAlertsEnabled(s), true);
});

test("browser push opt-out is remembered", () => {
  const s = memStore();
  assert.equal(browserPushOptedOut(s), false);
  setBrowserPushOptedOut(true, s);
  assert.equal(browserPushOptedOut(s), true);
  setBrowserPushOptedOut(false, s);
  assert.equal(browserPushOptedOut(s), false);
});

test("granted permission alone is not on", () => {
  const base = { permission: "granted" as const, pushSupported: true, subscribed: true, optedOut: false };
  assert.equal(browserPushStatus(base), "on");
  assert.equal(browserPushStatus({ ...base, subscribed: false }), "off");
  assert.equal(browserPushStatus({ ...base, optedOut: true }), "off");
  assert.equal(browserPushStatus({ ...base, permission: "default" }), "off");
  assert.equal(browserPushStatus({ ...base, permission: "denied" }), "blocked");
  assert.equal(browserPushStatus({ ...base, permission: "unsupported" }), "unsupported");
  assert.equal(browserPushStatus({ ...base, pushSupported: false }), "unsupported");
});

test("test push outcome reads the server answer", () => {
  assert.equal(pushTestOutcome({ success: true, result: { sent: 1, failed: 0, total: 1 } }), "delivered");
  assert.equal(pushTestOutcome({ success: true, result: { sent: 0, failed: 0, total: 0 } }), "no-device");
  assert.equal(pushTestOutcome({ success: true, result: { sent: 0, failed: 1, total: 1 } }), "failed");
  assert.equal(pushTestOutcome({ success: false, error: "x" }), "failed");
  assert.equal(pushTestOutcome(null), "failed");
});
