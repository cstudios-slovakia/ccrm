/**
 * CCRM Service Worker (PWA Mobile & Desktop Web Push).
 *
 * Handles background push notifications when the app is installed as a PWA or closed.
 * Network-only strategy for fetch to prevent stale cache issues during updates.
 */

self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(keys.map((key) => caches.delete(key)));
    }).then(() => self.clients.claim())
  );
});


// Pass-through fetch handler. It never calls respondWith(), so every request goes
// straight to the network exactly as before: nothing is cached, nothing can go
// stale. It exists because Chrome only fires `beforeinstallprompt` (the in-app
// "Install" button) for a service worker that has a fetch handler; the browser
// menu entry works without one, the button does not.
self.addEventListener("fetch", () => {});

// The number on the installed app's icon = the user's unread notifications. An open,
// visible page keeps it current itself (useAppBadge in App.tsx); this covers the time
// when every window is closed or minimised and the page does not poll. It asks the
// server for the real count (session cookie, the same endpoint the page uses) rather
// than trusting the push payload, so a notification read on another device counts too.
// Signed out, offline or no Badging API: the badge is left as it was.
function refreshAppBadge() {
  const nav = self.navigator;
  if (!nav || typeof nav.setAppBadge !== "function") return Promise.resolve();
  return fetch("/api/notifications.php?limit=1", {
    credentials: "same-origin",
    headers: { Accept: "application/json" },
    cache: "no-store"
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((body) => {
      if (!body || body.success !== true) return;
      const count = Number(body.unreadCount);
      if (!Number.isFinite(count)) return;
      if (count > 0) return nav.setAppBadge(count);
      return typeof nav.clearAppBadge === "function" ? nav.clearAppBadge() : nav.setAppBadge(0);
    })
    .catch(() => {});
}

// Periodic background sync (registered by registerBadgeSync() in src/utils/appBadge.ts):
// the browser wakes the worker every few hours, so the badge catches up even when no
// push arrives, e.g. after the notifications were read on another device.
self.addEventListener("periodicsync", (event) => {
  if (event.tag === "ccrm-unread-badge") event.waitUntil(refreshAppBadge());
});

// Web Push event listener (RFC 8291/8292 payloads from Apple APNs / Google FCM)
self.addEventListener("push", (event) => {
  let payload = {
    title: "CCRM",
    body: "You have an update in CCRM.",
    icon: "/icon_192.png",
    badge: "/favicon.svg",
    url: "/#tasks",
    tag: "ccrm-notification",
    data: {}
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = Object.assign({}, payload, parsed);
    } catch (e) {
      payload.body = event.data.text() || payload.body;
    }
  }

  // TT2 D8.4: the server sends a silent "cleared" push when the presence question was
  // answered elsewhere or the cycle ended. Close the open notification and tell the open
  // pages; show nothing. Limitation: browsers that insist on a visible notification per
  // push (Safari/iOS web push) may show their generic fallback; a SW cannot prevent that.
  if (payload.data && payload.data.kind === "tt-presence-cleared") {
    event.waitUntil(
      self.registration.getNotifications({ tag: "tt-presence" }).then((open) => {
        open.forEach((n) => n.close());
        return clients.matchAll({ type: "window", includeUncontrolled: true });
      }).then((windowClients) => {
        windowClients.forEach((c) => c.postMessage({ type: "tt-presence-cleared" }));
      })
    );
    return;
  }

  const notificationOptions = {
    body: payload.body,
    icon: payload.icon || "/icon_192.png",
    badge: payload.badge || "/favicon.svg",
    tag: payload.tag || "ccrm-" + Date.now(),
    vibrate: [200, 100, 200],
    // A repeat of the same notice (renotify: false, e.g. the long-running timer reminder) stays quiet.
    renotify: payload.renotify !== false,
    // The presence question stays on screen until answered (D7.5); other pushes keep the browser default.
    requireInteraction: payload.requireInteraction === true,
    data: Object.assign({ url: payload.url || "/#tasks" }, payload.data || {})
  };
  // Action buttons (the presence Yes / No). Only well-formed ones, at most two; an id this file does
  // not know falls through to "open the app" in notificationclick.
  if (Array.isArray(payload.actions)) {
    const actions = payload.actions
      .filter((a) => a && typeof a.action === "string" && typeof a.title === "string")
      .slice(0, 2)
      .map((a) => ({ action: a.action, title: a.title }));
    if (actions.length) notificationOptions.actions = actions;
  }

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(payload.title, notificationOptions),
      clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
        windowClients.forEach((c) => c.postMessage({ type: "ccrm-notification-received", data: payload.data || {} }));
      }),
      refreshAppBadge(),
    ])
  );
});

// The presence buttons answer with the signed-in session, through the endpoint the app itself uses
// (api/time_entries.php, session auth): Yes = confirm, No / Stop = stop all (also ends pauses),
// Resume = resume all. Signed out, too late (409 paused), a timer that needs a project, or offline:
// nothing was answered, so the app opens at the time-tracking view where the dialog finishes it.
const TT_ANSWERS = {
  "tt-confirm": { action: "confirm" },
  "tt-stop": { action: "stop", all: true },
  "tt-resume": { action: "resume", all: true }
};

function answerPresence(actionId, feedback) {
  return fetch("/api/time_entries.php", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(TT_ANSWERS[actionId])
  })
    .then((res) => res.json().catch(() => null).then((body) => res.ok && body && body.success === true))
    .catch(() => false)
    .then((ok) => {
      if (!ok) return false;
      const line = feedback && typeof feedback[actionId] === "string" ? feedback[actionId] : "";
      return clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
        // Open pages re-read the running state (same message as the silent "cleared" push).
        windowClients.forEach((c) => c.postMessage({ type: "tt-presence-cleared" }));
        if (!line) return true;
        // A short confirmation on the same tag, closed again after a few seconds.
        return self.registration
          .showNotification(line, { tag: "tt-presence", silent: true, icon: "/icon_192.png", badge: "/favicon.svg", data: { url: "/#time-tracking", kind: "tt-presence-result" } })
          .then(() => new Promise((resolve) => setTimeout(resolve, 4000)))
          .then(() => self.registration.getNotifications({ tag: "tt-presence" }))
          .then((open) => {
            open.filter((n) => n.data && n.data.kind === "tt-presence-result").forEach((n) => n.close());
            return true;
          });
      });
    });
}

// Open or focus CRM when user taps the notification
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const clicked = event.notification.data || {};
  if (event.action && clicked.kind === "tt-presence" && Object.prototype.hasOwnProperty.call(TT_ANSWERS, event.action)) {
    event.waitUntil(
      answerPresence(event.action, clicked.feedback).then((answered) => {
        if (!answered) return openApp(new URL("/#time-tracking", self.location.origin).href);
      })
    );
    return;
  }

  // The notification payload is data, not code: only a URL on this origin may be
  // opened. Anything else (an absolute URL to another site, javascript:, data:) falls
  // back to the tasks view instead of sending the user — or the focused CRM window —
  // somewhere an attacker chose.
  // A click on the body of a presence notification only opens the app at the time-tracking view;
  // its buttons were handled above.
  const data = event.notification.data || {};
  const isPresence = data.kind === "tt-presence";
  const taskId = data.taskId || (data.entityType === "task" && data.entityId ? data.entityId : "");
  let requested = isPresence ? "/#time-tracking" : data.url;
  const isGenericTasks = !requested || /^\/?#?tasks\/?$/i.test(String(requested).trim()) || String(requested).trim() === "/";
  if (!isPresence && isGenericTasks && taskId) {
    requested = "/#task-" + encodeURIComponent(String(taskId));
  }

  let targetUrl = isPresence ? "/#time-tracking" : "/#tasks";
  try {
    if (requested) {
      const parsed = new URL(requested, self.location.origin);
      if (parsed.origin === self.location.origin) {
        targetUrl = parsed.href;
      }
    }
  } catch (_) {
    // malformed URL: keep the default
  }

  event.waitUntil(openApp(targetUrl));
});

// Focus an open CRM window and deliver the hash route, else open a new one.
function openApp(targetUrl) {
  return (
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      // If a CRM window is already open, focus it and deliver the exact hash route
      for (let client of windowClients) {
        if ("focus" in client && client.url && client.url.includes(self.registration.scope)) {
          const samePath = (() => {
            try {
              return new URL(client.url).pathname === new URL(targetUrl).pathname;
            } catch (_) {
              return false;
            }
          })();
          return client.focus().then((focused) => {
            const target = focused || client;
            target.postMessage({ type: "ccrm-navigate", url: targetUrl });
            if (!samePath && "navigate" in target) {
              return target.navigate(targetUrl).catch(() => {});
            }
          });
        }
      }
      // If no window is open, open a new window
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
}
