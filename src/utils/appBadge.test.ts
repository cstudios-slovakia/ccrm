import assert from "node:assert/strict";
import test from "node:test";
import { BADGE_SYNC_MIN_INTERVAL_MS, BADGE_SYNC_TAG, registerBadgeSync } from "./appBadge.ts";

/** A fake browser: Badging API, a service worker with periodicSync, and a permission state. */
const withBrowser = async (
  opts: { permission?: PermissionState; periodicSync?: boolean; tags?: string[]; badging?: boolean },
  run: (registered: { tag: string; minInterval?: number }[]) => Promise<void>,
) => {
  const registered: { tag: string; minInterval?: number }[] = [];
  const periodicSync = {
    getTags: async () => opts.tags ?? [],
    register: async (tag: string, o?: { minInterval: number }) => void registered.push({ tag, minInterval: o?.minInterval }),
  };
  const fake = {
    ...(opts.badging === false ? {} : { setAppBadge: async () => {}, clearAppBadge: async () => {} }),
    serviceWorker: { ready: Promise.resolve(opts.periodicSync === false ? {} : { periodicSync }) },
    permissions: { query: async () => ({ state: opts.permission ?? "granted" }) },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: fake, configurable: true });
  try {
    await run(registered);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
};

test("an installed app with the permission registers the badge sync once", async () => {
  await withBrowser({}, async (registered) => {
    assert.equal(await registerBadgeSync(), true);
    assert.deepEqual(registered, [{ tag: BADGE_SYNC_TAG, minInterval: BADGE_SYNC_MIN_INTERVAL_MS }]);
  });
  await withBrowser({ tags: [BADGE_SYNC_TAG] }, async (registered) => {
    assert.equal(await registerBadgeSync(), true);
    assert.deepEqual(registered, []);
  });
});

test("no permission, no periodicSync or no Badging API: nothing is registered", async () => {
  for (const opts of [{ permission: "prompt" as const }, { permission: "denied" as const }, { periodicSync: false }, { badging: false }]) {
    await withBrowser(opts, async (registered) => {
      assert.equal(await registerBadgeSync(), false);
      assert.deepEqual(registered, []);
    });
  }
});
