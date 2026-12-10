/**
 * The presence notification buttons in public/sw.js (Yes / No on the question, Resume / Stop after the
 * pause): the push forwards them, a button click answers through api/time_entries.php, and anything that
 * did not go through falls back to opening the app. Runs the real file in a stubbed worker scope.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

function makeWorker({ fetchImpl }) {
  const listeners = {};
  const shown = [];
  const posted = [];
  const opened = [];
  const open = [];
  const self = {
    location: { origin: "https://crm.test" },
    registration: {
      scope: "https://crm.test/",
      showNotification: async (title, options) => {
        shown.push({ title, options });
        open.push({ tag: options.tag, data: options.data, closed: false, close() { this.closed = true; } });
      },
      getNotifications: async ({ tag }) => open.filter((n) => n.tag === tag && !n.closed),
    },
    clients: { claim: async () => {} },
    skipWaiting() {},
    addEventListener: (type, fn) => (listeners[type] = fn),
  };
  const clients = {
    matchAll: async () => [{ url: "https://crm.test/#dashboard", focus: async () => ({ postMessage: (m) => posted.push(m), url: "https://crm.test/#dashboard" }), postMessage: (m) => posted.push(m) }],
    openWindow: async (url) => opened.push(url),
  };
  const context = vm.createContext({
    self, clients, caches: { keys: async () => [], delete: async () => true }, fetch: fetchImpl, URL, JSON, Promise, Array, Object,
    setTimeout: (fn) => { fn(); return 0; },
    console,
  });
  vm.runInContext(source, context);
  const run = async (type, event) => {
    let pending = Promise.resolve();
    listeners[type]({ ...event, waitUntil: (p) => (pending = p) });
    await pending;
  };
  return { run, shown, posted, opened, open };
}

const question = {
  title: "Still working?",
  body: "Website\nTimers pause at 08:50",
  tag: "tt-presence",
  requireInteraction: true,
  actions: [{ action: "tt-confirm", title: "Yes" }, { action: "tt-stop", title: "No, stop timers" }],
  data: { url: "/#time-tracking", kind: "tt-presence", phase: "question", feedback: { "tt-confirm": "Check-in confirmed", "tt-stop": "Timers stopped" } },
};

const ok = (body = { success: true }) => async () => ({ ok: true, status: 200, json: async () => body });

test("the push forwards its buttons and keeps the question on screen", async () => {
  const w = makeWorker({ fetchImpl: ok() });
  await w.run("push", { data: { json: () => question } });
  const { options } = w.shown[0];
  assert.deepEqual(JSON.parse(JSON.stringify(options.actions)), question.actions);
  assert.equal(options.requireInteraction, true);
});

test("a push without buttons gets none, and malformed ones are dropped", async () => {
  const w = makeWorker({ fetchImpl: ok() });
  await w.run("push", { data: { json: () => ({ title: "Task", body: "x", actions: [{ action: 1 }, null, { action: "a", title: "A" }, { action: "b", title: "B" }, { action: "c", title: "C" }] }) } });
  assert.deepEqual(JSON.parse(JSON.stringify(w.shown[0].options.actions)), [{ action: "a", title: "A" }, { action: "b", title: "B" }]);
  assert.equal(w.shown[0].options.requireInteraction, false);
  const plain = makeWorker({ fetchImpl: ok() });
  await plain.run("push", { data: { json: () => ({ title: "Task", body: "x" }) } });
  assert.equal("actions" in plain.shown[0].options, false);
});

for (const [actionId, expected] of [
  ["tt-confirm", { action: "confirm" }],
  ["tt-stop", { action: "stop", all: true }],
  ["tt-resume", { action: "resume", all: true }],
]) {
  test(`${actionId} posts ${expected.action} to the time-entries endpoint, tells open pages, shows the feedback`, async () => {
    const calls = [];
    const w = makeWorker({ fetchImpl: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ success: true }) }; } });
    const notification = { data: { ...question.data, feedback: { ...question.data.feedback, "tt-resume": "Timers resumed" } }, close() { this.closed = true; } };
    await w.run("notificationclick", { notification, action: actionId });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/time_entries.php");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.credentials, "same-origin");
    assert.deepEqual(JSON.parse(calls[0].init.body), expected);
    assert.equal(notification.closed, true);
    assert.ok(w.posted.some((m) => m.type === "tt-presence-cleared"));
    assert.equal(w.opened.length, 0, "answering does not open the app");
    assert.equal(w.shown.length, 1);
    assert.equal(w.open.every((n) => n.closed), true, "the feedback notice closes itself");
  });
}

for (const [label, fetchImpl] of [
  ["a refused answer (409 paused / project_required)", async () => ({ ok: false, status: 409, json: async () => ({ success: false, code: "paused" }) })],
  ["a signed-out session", async () => ({ ok: false, status: 401, json: async () => null })],
  ["being offline", async () => { throw new Error("offline"); }],
]) {
  test(`${label} opens the app at the time-tracking view instead`, async () => {
    const w = makeWorker({ fetchImpl });
    await w.run("notificationclick", { notification: { data: question.data, close() {} }, action: "tt-stop" });
    // The stub has an open window, so it is focused and told to navigate.
    assert.ok(w.posted.some((m) => m.type === "ccrm-navigate" && m.url === "https://crm.test/#time-tracking"));
    assert.equal(w.shown.length, 0);
  });
}

test("clicking the body (no button) still only opens the app, and an unknown button does too", async () => {
  let called = 0;
  const w = makeWorker({ fetchImpl: async () => { called++; return { ok: true, json: async () => ({ success: true }) }; } });
  await w.run("notificationclick", { notification: { data: question.data, close() {} }, action: "" });
  await w.run("notificationclick", { notification: { data: question.data, close() {} }, action: "tt-delete-everything" });
  assert.equal(called, 0);
  assert.equal(w.posted.filter((m) => m.type === "ccrm-navigate").length, 2);
});

test("a button on a notification that is not a presence one is never answered", async () => {
  let called = 0;
  const w = makeWorker({ fetchImpl: async () => { called++; return { ok: true, json: async () => ({ success: true }) }; } });
  await w.run("notificationclick", { notification: { data: { url: "/#tasks" }, close() {} }, action: "tt-stop" });
  assert.equal(called, 0);
});
