import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

/**
 * public/sw.js sets the app icon badge from the server's unread-notification count
 * when a push arrives (the page cannot: it does not poll while closed or hidden).
 * The real file runs in a VM with a fake service-worker global.
 */
import { BADGE_SYNC_TAG } from "./appBadge.ts";

const SW_SOURCE = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");

type Response = { ok: boolean; body: unknown } | "offline";

const runEvent = async (
  response: Response,
  opts: { badging?: boolean; event?: "push" | "periodicsync"; tag?: string } = {},
) => {
  const listeners: Record<string, (event: any) => void> = {};
  const badge: number[] = [];
  const fetched: string[] = [];
  const pending: Promise<unknown>[] = [];
  const navigator =
    opts.badging === false
      ? {}
      : {
          setAppBadge: async (n: number) => void badge.push(n),
          clearAppBadge: async () => void badge.push(0),
        };
  const self = {
    navigator,
    location: { origin: "https://crm.example.test" },
    registration: { showNotification: async () => {}, getNotifications: async () => [], scope: "/" },
    addEventListener: (name: string, fn: (event: any) => void) => (listeners[name] = fn),
    skipWaiting: () => {},
  };
  const context = vm.createContext({
    self,
    clients: { matchAll: async () => [] },
    caches: { keys: async () => [] },
    fetch: async (url: string) => {
      fetched.push(url);
      if (response === "offline") throw new TypeError("Failed to fetch");
      return { ok: response.ok, json: async () => response.body };
    },
    URL,
    Number,
    Promise,
    setTimeout,
  });
  vm.runInContext(SW_SOURCE, context);
  const waitUntil = (p: Promise<unknown>) => pending.push(p);
  if (opts.event === "periodicsync") listeners.periodicsync({ tag: opts.tag ?? BADGE_SYNC_TAG, waitUntil });
  else listeners.push({ data: { json: () => ({ title: "Jana", body: "@Erik look" }), text: () => "" }, waitUntil });
  await Promise.all(pending);
  return { badge, fetched };
};

test("a push sets the badge to the server's unread count", async () => {
  const { badge, fetched } = await runEvent({ ok: true, body: { success: true, unreadCount: 3 } });
  assert.deepEqual(fetched, ["/api/notifications.php?limit=1"]);
  assert.deepEqual(badge, [3]);
});

test("nothing unread clears the badge", async () => {
  const { badge } = await runEvent({ ok: true, body: { success: true, unreadCount: 0 } });
  assert.deepEqual(badge, [0]);
});

test("signed out, an error or offline leaves the badge alone", async () => {
  assert.deepEqual((await runEvent({ ok: false, body: { success: false } })).badge, []);
  assert.deepEqual((await runEvent({ ok: true, body: { success: false } })).badge, []);
  assert.deepEqual((await runEvent("offline")).badge, []);
});

test("without the Badging API it does not even ask the server", async () => {
  const { fetched } = await runEvent({ ok: true, body: { success: true, unreadCount: 2 } }, { badging: false });
  assert.deepEqual(fetched, []);
});

test("the periodic sync refreshes the badge the same way", async () => {
  const { badge, fetched } = await runEvent(
    { ok: true, body: { success: true, unreadCount: 5 } },
    { event: "periodicsync" },
  );
  assert.deepEqual(fetched, ["/api/notifications.php?limit=1"]);
  assert.deepEqual(badge, [5]);
});

test("a periodic sync with another tag is not ours", async () => {
  const { fetched } = await runEvent(
    { ok: true, body: { success: true, unreadCount: 5 } },
    { event: "periodicsync", tag: "something-else" },
  );
  assert.deepEqual(fetched, []);
});
